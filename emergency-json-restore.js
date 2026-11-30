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
      groups, total, exportedAt: String(backup.exportedAt || ""),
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
      const request = factory.open("memo-nexus");
      request.onupgradeneeded = () => request.transaction.abort(); // Do not create an empty production DB.
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("既存のMemo-Nexusデータベースを開けませんでした"));
      request.onblocked = () => reject(new Error("別タブがデータベースを使用しています"));
    });
  }
  async function restoreMissingOnly(plan, factory) {
    const prepared = {};
    for (const [name, records] of Object.entries(plan.groups)) {
      // Decode and validate all exported binary data before starting writes.
      prepared[name] = records.map(revive);
    }
    const db = await openExistingDatabase(factory);
    try {
      const names = Object.keys(STORE_KEYS).filter(name => prepared[name]?.length);
      if (!names.every(name => db.objectStoreNames.contains(name))) {
        throw new Error("復元先のデータベースに必要なストアがありません");
      }
      const totals = { added: 0, existing: 0, byStore: {} };
      if (!names.length) return totals;
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(names, "readwrite");
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error("復元トランザクションが失敗しました"));
        transaction.onabort = () => reject(transaction.error || new Error("復元を中止しました。変更は一括で取り消されます"));
        for (const name of names) {
          const store = transaction.objectStore(name);
          const counts = { added: 0, existing: 0 };
          totals.byStore[name] = counts;
          for (const record of prepared[name]) {
            const request = store.get(record[STORE_KEYS[name]]);
            request.onsuccess = () => {
              if (request.result !== undefined) {
                counts.existing++;
                totals.existing++;
              } else {
                store.add(record); // add, never put: a competing writer cannot be overwritten.
                counts.added++;
                totals.added++;
              }
            };
          }
        }
      });
      return totals;
    } finally {
      db.close();
    }
  }
  const api = { STORE_KEYS, MAX_JSON_BYTES, parseBackup, revive, restoreMissingOnly };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MemoNexusEmergencyRestore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
