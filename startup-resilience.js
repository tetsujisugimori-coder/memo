(function initStartupResilience(scope) {
  "use strict";
  const LIMITS = Object.freeze({
    openDb: 15000, read: 10000, write: 12000, tags: 10000,
    localInit: 12000, localConfig: 3000, permission: 4000, targetMatch: 2000
  });
  const STORE_NAMES = Object.freeze([
    "notes", "collections", "tags", "attachments",
    "note-tombstones", "note-conflicts", "local-config"
  ]);
  class DeadlineError extends Error {
    constructor(stage) {
      super("処理が制限時間内に完了しませんでした");
      this.name = "DeadlineError";
      this.code = "STARTUP_TIMEOUT";
      this.stage = stage;
    }
  }
  function withDeadline(work, ms, stage) {
    if (!Number.isFinite(ms) || ms <= 0) return Promise.reject(new RangeError("Invalid deadline"));
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new DeadlineError(stage));
      }, ms);
      Promise.resolve().then(work).then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }
  function createJournal(maxEntries = 64) {
    const records = [];
    function record(stage, status, elapsedMs = null) {
      // Names and statuses only. Never retain note text, paths, errors or draft contents.
      records.push({ stage: String(stage), status: String(status), elapsedMs: elapsedMs == null ? null : Math.max(0, Math.round(elapsedMs)) });
      if (records.length > maxEntries) records.splice(0, records.length - maxEntries);
    }
    return { record, entries: () => records.map((entry) => ({ ...entry })) };
  }
  function snapshot(items) {
    if (!Array.isArray(items)) return [];
    if (typeof structuredClone === "function") return structuredClone(items);
    return JSON.parse(JSON.stringify(items));
  }
  function readStore(db, name) {
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(name, "readonly");
        const request = tx.objectStore(name).getAll();
        let values;
        request.onsuccess = () => { values = request.result; };
        request.onerror = () => reject(request.error || new Error("Read failed"));
        tx.oncomplete = () => resolve(values || []);
        tx.onerror = () => reject(tx.error || new Error("Transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
      } catch (error) {
        reject(error);
      }
    });
  }
  function toBase64(bytes) {
    let out = "";
    // Blocks are divisible by three, so padding is only emitted at the end.
    for (let i = 0; i < bytes.length; i += 8190) {
      out += btoa(String.fromCharCode(...bytes.subarray(i, i + 8190)));
    }
    return out;
  }
  async function serialize(value, seen = new WeakSet()) {
    if (value == null || typeof value !== "object") return value;
    if (typeof Blob !== "undefined" && value instanceof Blob) {
      const bytes = new Uint8Array(await value.arrayBuffer());
      return { __memoNexusBinary: "base64", mimeType: value.type, size: value.size, data: toBase64(bytes) };
    }
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return { __memoNexusBinary: "base64", size: bytes.byteLength, data: toBase64(bytes) };
    }
    if (seen.has(value)) throw new Error("Cyclic object");
    seen.add(value);
    if (Array.isArray(value)) {
      const items = [];
      for (const entry of value) items.push(await serialize(entry, seen));
      seen.delete(value);
      return items;
    }
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      // A FileSystemDirectoryHandle is not JSON-serializable and must never be
      // exported as a misleading empty object or a filesystem path.
      if (item && typeof item === "object" && (item.kind === "directory" || item.kind === "file")
          && typeof item.queryPermission === "function") {
        out[key] = { __memoNexusOmitted: "file-system-handle" };
      } else {
        out[key] = await serialize(item, seen);
      }
    }
    seen.delete(value);
    return out;
  }
  async function collectEmergencyBackup({ db, notes = [], collections = [], getDraft, getDraftMirrors, perStoreMs = 10000 }) {
    const result = {
      format: "memo-nexus-emergency-readonly",
      version: 1,
      exportedAt: new Date().toISOString(),
      restoreCompatibility: "NOT_VERIFIED",
      consistency: "PER_STORE_NOT_ATOMIC",
      complete: false,
      statuses: {},
      stores: {},
      draftRaw: null
    };
    for (const name of STORE_NAMES) {
      if (!db || !db.objectStoreNames?.contains(name)) {
        result.statuses[name] = "not_available";
        const fallback = name === "notes" ? notes : name === "collections" ? collections : [];
        if (fallback.length) {
          result.stores[name] = await serialize(snapshot(fallback));
          result.statuses[name] = "memory_snapshot_only";
        }
        continue;
      }
      try {
        const records = await withDeadline(() => readStore(db, name), perStoreMs, "export:" + name);
        if (name === "local-config") {
          // Remove stored directory handles. Their names and access grants do not
          // constitute portable backup settings.
          result.stores[name] = await withDeadline(() => serialize(records.filter((r) => r?.key !== "directoryHandle")), perStoreMs, "encode:" + name);
          result.statuses[name] = "partial_directory_handle_excluded";
        } else {
          result.stores[name] = await withDeadline(() => serialize(name === "attachments" ? records.map(record => scope.MemoNexusAttachmentStoragePreview?.asBlob(record) ?? record) : records), perStoreMs, "encode:" + name);
          result.statuses[name] = "collected";
        }
      } catch (error) {
        result.statuses[name] = error?.code === "STARTUP_TIMEOUT" ? "timeout" : "failed";
        if (name === "notes" && notes.length) {
          result.stores[name] = await serialize(snapshot(notes));
          result.statuses[name] = "memory_snapshot_only";
        }
        if (name === "collections" && collections.length) {
          result.stores[name] = await serialize(snapshot(collections));
          result.statuses[name] = "memory_snapshot_only";
        }
      }
    }
    try {
      result.draftRaw = typeof getDraft === "function" ? getDraft() : null;
      if (getDraftMirrors) result.draftMirrors = getDraftMirrors();
      result.statuses.draft = "collected";
    } catch {
      result.statuses.draft = "failed";
    }
    result.complete = STORE_NAMES.every((name) => result.statuses[name] === "collected")
      && result.statuses.draft === "collected";
    return result;
  }
  function openRecoveryScreen({ document: doc, guard, notes = [], collections = [], db, getDraft, getDraftMirrors, journal, reason }) {
    if (!guard || !doc) return false;
    let container = doc.getElementById("memoStartupRecovery");
    if (!container) {
      container = doc.createElement("section");
      container.id = "memoStartupRecovery";
      container.style.cssText = "margin-top:16px;border-top:1px solid currentColor;padding-top:12px";
      guard.querySelector(".app-startup-card")?.appendChild(container);
    }
    const safeNotes = snapshot(notes);
    const safeCollections = snapshot(collections);
    container.replaceChildren();
    const info = doc.createElement("p");
    info.textContent = "読み取り専用復旧モード。通常の編集・移行・ローカル同期は行いません。確認できたメモ " + safeNotes.length + "件、コレクション " + safeCollections.length + "件。原因候補: " + String(reason || "UNKNOWN") + "。";
    container.appendChild(info);
    const input = doc.createElement("input");
    input.type = "search";
    input.placeholder = "メモを検索（読み取り専用）";
    input.setAttribute("aria-label", input.placeholder);
    input.style.width = "100%";
    const list = doc.createElement("select");
    list.size = 6;
    list.style.cssText = "width:100%;margin:8px 0";
    list.setAttribute("aria-label", "復旧メモ一覧");
    const body = doc.createElement("textarea");
    body.readOnly = true;
    body.setAttribute("aria-label", "メモ本文（読み取り専用）");
    body.style.cssText = "width:100%;min-height:12rem;resize:vertical";
    function renderList() {
      const query = input.value.toLocaleLowerCase();
      const found = safeNotes.filter((n) => (String(n.title || "") + "\n" + String(n.body || "")).toLocaleLowerCase().includes(query));
      list.replaceChildren();
      found.slice(0, 500).forEach((note) => {
        const option = doc.createElement("option");
        option.value = String(safeNotes.indexOf(note));
        option.textContent = String(note.title || "無題のメモ");
        list.appendChild(option);
      });
      info.textContent = "読み取り専用復旧モード。メモ " + safeNotes.length + "件（検索結果 " + found.length + "件）、コレクション " + safeCollections.length + "件。";
      body.value = "";
    }
    input.addEventListener("input", renderList);
    list.addEventListener("change", () => {
      const note = safeNotes[Number(list.value)];
      body.value = note ? String(note.body || "") : "";
    });
    container.append(input, list, body);
    const collectionText = doc.createElement("details");
    const summary = doc.createElement("summary");
    summary.textContent = "コレクション名を確認";
    const names = doc.createElement("p");
    names.textContent = safeCollections.map((c) => String(c.name || "無名")).join(" / ");
    collectionText.append(summary, names);
    container.appendChild(collectionText);
    const exportButton = doc.createElement("button");
    exportButton.type = "button";
    exportButton.textContent = "緊急JSONを書き出す（完全性未保証）";
    const status = doc.createElement("p");
    status.setAttribute("role", "status");
    exportButton.addEventListener("click", async () => {
      exportButton.disabled = true;
      status.textContent = "保存データを読み取り専用で収集中。取得できない項目は未取得として記録します。";
      try {
        const backup = await collectEmergencyBackup({ db, notes: safeNotes, collections: safeCollections, getDraft, getDraftMirrors });
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
        const link = doc.createElement("a");
        link.href = url;
        link.download = "memo-nexus-emergency-readonly-" + new Date().toISOString().slice(0, 10) + ".json";
        doc.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.textContent = "緊急JSONを書き出しました。復元互換性は未検証です。未取得項目はJSON内のstatusesで確認してください。";
      } catch {
        status.textContent = "緊急JSONの作成に失敗しました。ブラウザのサイトデータを削除しないでください。";
      } finally {
        exportButton.disabled = false;
      }
    });
    container.append(exportButton, status);
    const restoreLink = doc.createElement("a");
    restoreLink.href = "emergency-restore.html";
    restoreLink.target = "_blank";
    restoreLink.rel = "noopener";
    restoreLink.textContent = "緊急JSONを検証・復元（別画面、既存メモを上書きしません）";
    container.appendChild(restoreLink);
    const diagnostic = doc.createElement("details");
    const diagTitle = doc.createElement("summary");
    diagTitle.textContent = "起動診断（本文・保存先パスは含みません）";
    const pre = doc.createElement("pre");
    pre.style.cssText = "overflow:auto;white-space:pre-wrap";
    pre.textContent = JSON.stringify(journal?.entries() || [], null, 2);
    diagnostic.append(diagTitle, pre);
    container.appendChild(diagnostic);
    renderList();
    return true;
  }
  const api = { LIMITS, STORE_NAMES, DeadlineError, withDeadline, createJournal, snapshot, readStore, serialize, collectEmergencyBackup, openRecoveryScreen };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (scope) scope.MemoNexusStartupResilience = api;
})(typeof window !== "undefined" ? window : globalThis);
