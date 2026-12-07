(function initNoteTombstone(globalScope) {
  "use strict";

  const DEFAULT_STORE_NAME = "note-tombstones";
  const ERROR_CODE = "NOTE_PERMANENTLY_DELETED";
  const RESTORE_HISTORY_KEY = "portableRestoreHistoryV1";
  const restoreReceiptKey = digest => "portableRestoreZipV1:" + digest;
  const transactionErrors = new WeakMap();

  function uniqueNoteIds(noteIds) {
    return [...new Set((noteIds || []).filter(Boolean).map(String))].sort();
  }

  function installStore(database, storeName = DEFAULT_STORE_NAME) {
    if (!database.objectStoreNames.contains(storeName)) {
      const store = database.createObjectStore(storeName, { keyPath: "noteId" });
      store.createIndex("deletedAt", "deletedAt");
    }
  }

  function createError(noteId, tombstone) {
    const error = new Error("このメモは完全削除済みのため保存できません");
    error.code = ERROR_CODE;
    error.noteId = String(noteId);
    error.tombstone = tombstone || null;
    return error;
  }

  function transactionError(transaction, fallbackMessage = "メモの保存に失敗しました") {
    return transactionErrors.get(transaction) || transaction.error || new Error(fallbackMessage);
  }

  // Tombstone の確認と notes への書き込みを同一トランザクション内で直列化します。
  function guardWrites(transaction, noteIds, onAllowed, storeName = DEFAULT_STORE_NAME, { bulkMigration = false } = {}) {
    if (!transaction || typeof transaction.objectStore !== "function") throw new Error("transaction is required");
    if (typeof onAllowed !== "function") throw new Error("onAllowed is required");
    const ids = uniqueNoteIds(noteIds);
    const tombstoneStore = transaction.objectStore(storeName);
    if (!ids.length) { onAllowed(); return; }
    if (bulkMigration) {
      const keys = tombstoneStore.getAllKeys();
      keys.onsuccess = () => {
        const deleted = new Set(keys.result);
        const blocked = ids.find(id => deleted.has(id));
        if (blocked) guardWrites(transaction, [blocked], onAllowed, storeName);
        else onAllowed();
      };
      return;
    }
    let remaining = ids.length;
    // Queue all lookups before yielding. IndexedDB dispatches them in request order.
    for (const noteId of ids) {
      const request = tombstoneStore.get(noteId);
      request.onsuccess = () => {
        if (transactionErrors.has(transaction)) return;
        if (!request.result) {
          if (--remaining === 0) onAllowed();
          return;
        }
        transactionErrors.set(transaction, createError(noteId, request.result));
        try {
          transaction.abort();
        } catch (_) {
          // The transaction may already be aborting; its abort handler returns the saved error.
        }
      };
      request.onerror = () => {
        if (!transactionErrors.has(transaction)) transactionErrors.set(transaction, request.error || new Error("完全削除情報を確認できませんでした"));
      };
    }
  }

  function normalizeTombstone(value) {
    if (!value?.noteId || !value?.deletionId || !value?.deletedAt) throw new Error("valid tombstone is required");
    const tombstone = {
      noteId: String(value.noteId),
      deletionId: String(value.deletionId),
      deletedAt: String(value.deletedAt),
      schemaVersion: 1
    };
    if (value.source) tombstone.source = String(value.source);
    return tombstone;
  }

  function putTombstones(transaction, tombstones, storeName = DEFAULT_STORE_NAME) {
    const store = transaction.objectStore(storeName);
    return (tombstones || []).map((value) => {
      const tombstone = normalizeTombstone(value);
      store.put(tombstone);
      return tombstone;
    });
  }

  function writeAttachments({ database, items, attachmentStoreName = "attachments", tombstoneStoreName = DEFAULT_STORE_NAME } = {}) {
    if (!database || typeof database.transaction !== "function") return Promise.reject(new Error("database is required"));
    const attachments = Array.isArray(items) ? items : [];
    const invalid = attachments.find((item) => !String(item?.memoId || "").trim());
    if (invalid) {
      const error = new Error("attachment memoId is required");
      error.code = "ATTACHMENT_MEMO_ID_REQUIRED";
      error.attachmentId = invalid?.id || null;
      return Promise.reject(error);
    }
    if (!attachments.length) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      let transaction;
      try {
        transaction = database.transaction([attachmentStoreName, tombstoneStoreName], "readwrite");
        const attachmentStore = transaction.objectStore(attachmentStoreName);
        guardWrites(transaction, attachments.map((item) => item.memoId), () => {
          attachments.forEach((item) => attachmentStore.put(item));
        }, tombstoneStoreName);
      } catch (error) {
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(attachments);
      transaction.onerror = () => reject(transactionError(transaction, "添付ファイルの保存に失敗しました"));
      transaction.onabort = () => reject(transactionError(transaction, "添付ファイルの保存を安全のため中止しました"));
    });
  }

  // This local witness starts at export. It is never imported from a backup.
  function deletionEvidence(rows) {
    if (!Array.isArray(rows)) return null;
    const ids = new Set();
    const entries = [];
    for (const row of rows) {
      if (row?.schemaVersion !== 1 || typeof row.noteId !== "string" || !row.noteId.trim() ||
          typeof row.deletionId !== "string" || !row.deletionId.trim() || ids.has(row.noteId) ||
          typeof row.deletedAt !== "string") return null;
      const timestamp = Date.parse(row.deletedAt);
      if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== row.deletedAt) return null;
      ids.add(row.noteId);
      entries.push([row.noteId, row.deletionId, row.deletedAt]);
    }
    return JSON.stringify(entries.sort((a, b) => a[0] < b[0] ? -1 : 1));
  }

  function readRestoreWitness(configStore, digest) {
    const ledger = configStore.get(RESTORE_HISTORY_KEY);
    const archive = configStore.get(restoreReceiptKey(digest));
    return () => ({ledger:ledger.result?.value, archive:archive.result?.value});
  }

  function restoreHistoryStatus(digest, witness, tombstones, liveIds, incomingIds) {
    const ledger = witness?.ledger, archive = witness?.archive;
    if (!digest || archive?.digest !== digest || !ledger?.epoch || archive.epoch !== ledger.epoch) return "unknown";
    const expected = deletionEvidence(ledger.tombstones);
    const actual = deletionEvidence(tombstones);
    if (expected === null || actual === null || actual !== expected) return "inconsistent";
    const live = new Set(liveIds);
    const deleted = new Set(tombstones.map(row => row.noteId));
    if (tombstones.some(row => live.has(row.noteId))) return "inconsistent";
    return incomingIds.every(id => live.has(id) || deleted.has(id)) ? "verified" : "unknown";
  }

  function recordDeletionsForRestore(configStore, tombstones) {
    const request = configStore.get(RESTORE_HISTORY_KEY);
    request.onsuccess = () => {
      if (!request.result) return;
      const receipt = request.result.value;
      if (!Array.isArray(receipt?.tombstones)) {
        configStore.delete(RESTORE_HISTORY_KEY);
        return;
      }
      configStore.put({key:RESTORE_HISTORY_KEY, value:{...receipt, tombstones:receipt.tombstones.concat(tombstones)}});
    };
  }

  const api = {
    RESTORE_HISTORY_KEY, restoreReceiptKey, deletionEvidence, readRestoreWitness, restoreHistoryStatus, recordDeletionsForRestore,
    DEFAULT_STORE_NAME,
    ERROR_CODE,
    createError,
    guardWrites,
    installStore,
    normalizeTombstone,
    putTombstones,
    transactionError,
    uniqueNoteIds,
    writeAttachments
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusNoteTombstone = api;
})(typeof window !== "undefined" ? window : globalThis);
