(function initEmergencyJsonRestore(root) {
  "use strict";
  // Emergency JSON is not a portable ZIP. Never overwrite a matching ID,
  // import local-config, restore directory handles or clear existing stores.
  const STORE_KEYS = Object.freeze({
    notes: "id", collections: "id", tags: "id", attachments: "id",
    "note-tombstones": "noteId", "note-conflicts": "id"
  });
  // Deletion markers can block writes to an otherwise healthy existing note.
  // Review tombstones and conflict records manually rather than importing them
  // into a live database as an apparently non-destructive operation.
  const MANUAL_ONLY_STORES = new Set(["note-tombstones", "note-conflicts"]);
  const RESTORABLE = Object.keys(STORE_KEYS).filter(name => !MANUAL_ONLY_STORES.has(name));
  const TOMBSTONES = "note-tombstones";
  const SYSTEM_COLLECTION = "system-unclassified";
  const { normalizeTagIds } = typeof module !== "undefined" && module.exports
    ? require("./tags.js") : root.MemoNexusTags;
  const { extractAttachmentReferenceIds } = typeof module !== "undefined" && module.exports
    ? require("./attachment-utils.js") : root.MemoNexusAttachmentUtils;
  const MAX_JSON_BYTES = 256 * 1024 * 1024;
  function parseBackup(source) {
    const backup = typeof source === "string" ? JSON.parse(source) : source;
    if (!backup || backup.format !== "memo-nexus-emergency-readonly" || backup.version !== 1
        || !backup.stores || typeof backup.stores !== "object"
        || !backup.statuses || typeof backup.statuses !== "object") {
      throw new Error("Memo-Nexus緊急JSON v1ではありません");
    }
    const groups = {};
    let total = 0;
    for (const [name, keyPath] of Object.entries(STORE_KEYS)) {
      const status = backup.statuses[name];
      const allowed = status === "collected" || (["notes", "collections"].includes(name) && status === "memory_snapshot_only");
      if (!allowed) {
        groups[name] = [];
        continue;
      }
      const records = backup.stores[name];
      if (!Array.isArray(records)) throw new Error(name + "の配列がありません");
      const seen = new Set();
      for (const record of records) {
        if (!record || Array.isArray(record) || typeof record !== "object"
            || typeof record[keyPath] !== "string" || !record[keyPath]
            || seen.has(record[keyPath])) {
          throw new Error(name + "のIDが不正または重複しています");
        }
        seen.add(record[keyPath]);
      }
      groups[name] = MANUAL_ONLY_STORES.has(name) ? [] : records;
      if (!MANUAL_ONLY_STORES.has(name)) total += records.length;
    }
    if (!groups.notes.length && !groups.collections.length) {
      throw new Error("メモまたはコレクションの復元可能なデータがありません");
    }
    return {
      groups, total, sourceDeletedIds: (backup.statuses[TOMBSTONES] === "collected"
        ? backup.stores[TOMBSTONES] : []).map(record => record.noteId), exportedAt: String(backup.exportedAt || ""),
      skippedStores: Object.keys(STORE_KEYS).filter(name => !["collected", "memory_snapshot_only"].includes(backup.statuses[name])),
      manualOnlyStores: [...MANUAL_ONLY_STORES].filter(name => backup.statuses[name] === "collected" && backup.stores[name]?.length),
      hasDraft: typeof backup.draftRaw === "string" && backup.draftRaw.length > 0,
      sourceCompleteness: backup.complete === true ? "SOURCE_REPORTS_COMPLETE" : "SOURCE_REPORTS_PARTIAL"
    };
  }
  function binaryBytes(base64, declaredSize) {
    if (typeof base64 !== "string" || base64.length % 4 !== 0
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
      throw new Error("添付データのbase64形式が不正です");
    }
    const size = base64.length / 4 * 3 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
    if (!Number.isSafeInteger(declaredSize) || declaredSize !== size) {
      throw new Error("添付データのバイト数が一致しません");
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (let i = 0; i < base64.length; i += 32768) {
      const chunk = atob(base64.slice(i, i + 32768));
      for (let j = 0; j < chunk.length; j++) bytes[offset++] = chunk.charCodeAt(j);
    }
    return bytes;
  }
  function revive(value) {
    if (Array.isArray(value)) return value.map(revive);
    if (!value || typeof value !== "object") return value;
    if (value.__memoNexusOmitted) throw new Error("除外されたデータは復元できません");
    if (value.__memoNexusBinary) {
      if (value.__memoNexusBinary !== "base64") throw new Error("未知の添付形式です");
      const bytes = binaryBytes(value.data, value.size);
      return typeof value.mimeType === "string"
        ? new Blob([bytes], { type: value.mimeType })
        : bytes;
    }
    const result = {};
    for (const [key, field] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") throw new Error("不正なオブジェクトキーです");
      result[key] = revive(field);
    }
    return result;
  }
  function openExistingDatabase(factory) {
    return new Promise((resolve, reject) => {
      let blocked = false;
      const request = factory.open("memo-nexus");
      request.onupgradeneeded = () => request.transaction.abort(); // Do not create an empty production DB.
      request.onsuccess = () => {
        if (blocked) request.result.close();
        else resolve(request.result);
      };
      request.onerror = () => reject(new Error("既存のMemo-Nexusデータベースを開けませんでした"));
      request.onblocked = () => {
        blocked = true;
        reject(new Error("別タブがデータベースを使用しています"));
      };
    });
  }
  function prepareRecords(plan) {
    return Object.fromEntries(RESTORABLE.map(name => {
      const records = plan.groups[name] ?? [];
      const seen = new Set();
      return [name, records.map(original => {
        const record = revive(original);
        const key = STORE_KEYS[name];
        if (!record || Object.getPrototypeOf(record) !== Object.prototype
            || typeof record[key] !== "string" || !record[key]
            || record[key] !== original[key] || seen.has(record[key])) {
          throw new Error(name + "の復号後のIDが不正または重複しています");
        }
        seen.add(record[key]);
        const reference = name === "collections" ? record.parentId
          : name === "notes" ? record.collectionId : record.memoId;
        if (reference != null && typeof reference !== "string") {
          throw new Error(name + "の参照IDが不正です");
        }
        if (name === "notes" && ((record.body != null && typeof record.body !== "string")
            || (record.tags != null && (!Array.isArray(record.tags) || record.tags.some(tag => typeof tag !== "string"))))) {
          throw new Error("メモの本文またはタグが不正です");
        }
        if (name === "attachments" && (!record.memoId || !(record.blob instanceof Blob)
            || (record.size != null && record.size !== record.blob.size))) {
          throw new Error("添付の所有メモまたはデータが不正です");
        }
        return record;
      })];
    }));
  }

  function validateReferences(additions, stored) {
    const collections = new Map([...stored.collections, ...additions.collections].map(record => [record.id, record]));
    for (const collection of additions.collections) {
      const seen = new Set([collection.id]);
      let id = collection.parentId;
      while (id) {
        if (seen.has(id) || !collections.has(id) || id === SYSTEM_COLLECTION) {
          throw new Error("親コレクションが見つからないか、親子関係が循環しています");
        }
        seen.add(id);
        id = collections.get(id).parentId;
      }
    }
    const tags = new Set(normalizeTagIds([...stored.tags, ...additions.tags.map(tag => tag.id)]));
    const notes = new Set([...stored.notes, ...additions.notes.map(note => note.id)]);
    const attachments = new Map([...stored.attachments.values(), ...additions.attachments].map(item => [item.id, item]));
    for (const note of additions.notes) {
      if (note.collectionId && note.collectionId !== SYSTEM_COLLECTION && !collections.has(note.collectionId)) {
        throw new Error("メモの所属コレクションが見つかりません");
      }
      if (normalizeTagIds(note.tags).some(id => !tags.has(id))) {
        throw new Error("メモが参照するタグが見つかりません");
      }
      for (const id of extractAttachmentReferenceIds(note.body)) {
        if (attachments.get(id)?.memoId !== note.id) throw new Error("メモが参照する添付が見つからないか、所有メモが異なります");
      }
    }
    for (const item of additions.attachments) {
      if (!notes.has(item.memoId)) throw new Error("添付の所有メモが見つかりません");
    }
  }

  async function restoreMissingOnly(plan, factory) {
    const prepared = prepareRecords(plan);
    const db = await openExistingDatabase(factory);
    try {
      const names = [...RESTORABLE, TOMBSTONES];
      if (!names.every(name => db.objectStoreNames.contains(name))) {
        throw new Error("復元先のデータベースに必要なストアがありません");
      }
      // Read dependencies and queue all adds in one transaction. Competing saves and
      // permanent deletions serialize on the same notes and tombstone stores.
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(names, "readwrite");
        const totals = { added: 0, existing: 0, deleted: 0, byStore: {} };
        let failure;
        const abort = error => {
          failure ??= error;
          try { transaction.abort(); } catch (exception) {
            if (exception.name !== "InvalidStateError") throw exception;
          }
        };
        transaction.onabort = () => reject(failure || transaction.error || new Error("復元を中止しました"));
        transaction.onerror = event => abort(event.target.error || transaction.error || new Error("復元の書き込みに失敗しました"));
        transaction.oncomplete = () => resolve(totals);

        const stored = { attachments: new Map() };
        const attachmentIds = new Set(prepared.attachments.map(item => item.id));
        for (const note of prepared.notes) {
          for (const id of extractAttachmentReferenceIds(note.body)) attachmentIds.add(id);
        }
        let reads = 0;
        const read = (request, assign) => {
          reads++;
          request.onsuccess = () => {
            try {
              assign(request.result);
              if (--reads === 0) write();
            } catch (error) { abort(error); }
          };
        };
        const write = () => {
          const deletedIds = new Set([...stored[TOMBSTONES], ...(plan.sourceDeletedIds ?? [])]);
          const existing = {
            notes: new Set(stored.notes),
            collections: new Set(stored.collections.map(record => record.id)),
            tags: new Set(stored.tags),
            attachments: stored.attachments
          };
          const additions = {};
          for (const name of RESTORABLE) {
            const counts = { added: 0, existing: 0, deleted: 0 };
            totals.byStore[name] = counts;
            additions[name] = prepared[name].filter(record => {
              const owner = name === "notes" ? record.id : name === "attachments" ? record.memoId : null;
              if (existing[name].has(record.id)) {
                counts.existing++;
                totals.existing++;
                return false;
              }
              if (deletedIds.has(owner)) {
                counts.deleted++;
                totals.deleted++;
                return false;
              }
              return true;
            });
          }
          validateReferences(additions, stored);
          for (const name of RESTORABLE) {
            const store = transaction.objectStore(name);
            for (const record of additions[name]) {
              store.add(record);
              totals.byStore[name].added++;
              totals.added++;
            }
          }
        };
        try {
          for (const name of ["notes", "tags", TOMBSTONES]) {
            read(transaction.objectStore(name).getAllKeys(), value => { stored[name] = value; });
          }
          read(transaction.objectStore("collections").getAll(), value => { stored.collections = value; });
          const attachments = transaction.objectStore("attachments");
          for (const id of attachmentIds) {
            read(attachments.get(id), value => { if (value) stored.attachments.set(id, value); });
          }
        } catch (error) { abort(error); }
      });
    } finally {
      db.close();
    }
  }
  const api = { STORE_KEYS, MAX_JSON_BYTES, parseBackup, revive, restoreMissingOnly };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MemoNexusEmergencyRestore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
