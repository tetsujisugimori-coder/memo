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
  function isLegacyBackup(value) {
    return value && Object.getPrototypeOf(value) === Object.prototype
      && Object.keys(value).length === 4
      && typeof value.backupAt === "string" && Number.isFinite(Date.parse(value.backupAt))
      && Array.isArray(value.notes) && Array.isArray(value.collections)
      && Object.hasOwn(value, "draftRaw") && (value.draftRaw === null || typeof value.draftRaw === "string");
  }

  function parseBackup(source) {
    const input = typeof source === "string" ? JSON.parse(source) : source;
    const legacy = isLegacyBackup(input);
    const backup = legacy ? {
      format: "memo-nexus-emergency-readonly", version: 1, exportedAt: input.backupAt,
      stores: { notes: input.notes, collections: input.collections },
      statuses: { notes: "memory_snapshot_only", collections: "memory_snapshot_only" }, draftRaw: input.draftRaw
    } : input;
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
        if (legacy && name === "notes" && (typeof record.body !== "string" || typeof record.title !== "string"
            || !Object.hasOwn(record, "deletedAt") || (record.deletedAt != null && !Number.isFinite(Date.parse(record.deletedAt))))) {
          throw new Error("旧緊急JSONの本文・タイトル・ゴミ箱状態が不正です");
        }
        seen.add(record[keyPath]);
      }
      groups[name] = MANUAL_ONLY_STORES.has(name) ? [] : records;
      if (!MANUAL_ONLY_STORES.has(name)) total += records.length;
    }
    if (!groups.notes.length && !groups.collections.length) {
      throw new Error("メモまたはコレクションの復元可能なデータがありません");
    }
    const referenceWarnings = noteReferenceWarnings(groups.notes,
      new Set(groups.collections.map(item => item.id)), new Set(normalizeTagIds(groups.tags.map(item => item.id))),
      new Map(groups.attachments.map(item => [item.id, item])));
    return {
      groups, total, legacy, referenceWarnings, sourceDeletedIds: (backup.statuses[TOMBSTONES] === "collected"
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
      const request = factory.open(root.MemoNexusAttachmentStoragePreview?.databaseName() ?? "memo-nexus");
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

  async function previewDestination(plan, factory) {
    const db = await openExistingDatabase(factory);
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(["notes", TOMBSTONES], "readonly");
        const notes = tx.objectStore("notes").getAll();
        const tombstones = tx.objectStore(TOMBSTONES).getAllKeys();
        tx.onabort = () => reject(tx.error || new Error("復元先の読み取りを中止しました"));
        tx.oncomplete = () => {
          const stored = new Map(notes.result.map(row => [row.id, row]));
          const deleted = new Set([...tombstones.result, ...plan.sourceDeletedIds]);
          resolve({ existing: plan.groups.notes.filter(note => stored.has(note.id)).length,
            conflicts: plan.groups.notes.filter(note => stored.has(note.id)
              && (stored.get(note.id).body !== note.body || stored.get(note.id).title !== note.title)).map(note => note.id),
            deleted: plan.groups.notes.filter(note => !stored.has(note.id) && deleted.has(note.id)).length });
        };
      });
    } finally { db.close(); }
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
    const [warning] = noteReferenceWarnings(additions.notes, collections, tags, attachments);
    if (warning) throw new Error(warning.reasons.join("、") + "が見つからないか、所有メモが異なります");
    for (const item of additions.attachments) {
      if (!notes.has(item.memoId)) throw new Error("添付の所有メモが見つかりません");
    }
  }

  function noteReferenceWarnings(notes, collections, tags, attachments) {
    const warnings = [];
    for (const note of notes) {
      const reasons = [];
      if (note.collectionId && note.collectionId !== SYSTEM_COLLECTION && !collections.has(note.collectionId)) reasons.push("所属コレクション");
      if (normalizeTagIds(note.tags).some(id => !tags.has(id))) reasons.push("タグ定義");
      if ([...extractAttachmentReferenceIds(note.body)].some(id => attachments.get(id)?.memoId !== note.id)) reasons.push("添付本体");
      if (reasons.length) warnings.push({ id: note.id, reasons });
    }
    return warnings;
  }

  async function restoreMissingOnly(plan, factory) {
    const prepared = prepareRecords(plan);
    const codec = root.MemoNexusAttachmentStoragePreview;
    if (codec?.enabled()) prepared.attachments = await Promise.all(prepared.attachments.map(record => codec.encode({ ...record, mimeType: record.mimeType ?? record.blob.type })));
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
        const totals = { added: 0, existing: 0, deleted: 0, held: [], byStore: {} };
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
          if (plan.legacy) {
            const collectionIds = new Set([...existing.collections, ...additions.collections.map(item => item.id)]);
            const tagIds = new Set(normalizeTagIds([...existing.tags, ...additions.tags.map(item => item.id)]));
            totals.held = noteReferenceWarnings(additions.notes, collectionIds, tagIds, stored.attachments);
            const heldIds = new Set(totals.held.map(item => item.id));
            additions.notes = additions.notes.filter(note => !heldIds.has(note.id));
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
  const api = { STORE_KEYS, MAX_JSON_BYTES, parseBackup, previewDestination, revive, restoreMissingOnly };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MemoNexusEmergencyRestore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
