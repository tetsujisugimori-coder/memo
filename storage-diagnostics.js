(function initStorageDiagnostics(scope) {
  "use strict";

  const DATABASE = scope.MemoNexusAttachmentStoragePreview?.databaseName() ?? "memo-nexus";
  const SUPPORTED_VERSIONS = [7, 8];
  const APP_VERSION = "0.5.0";
  const STORES = ["notes", "collections", "tags", "attachments", "note-tombstones", "note-conflicts", "local-config"];
  const CONFIG_KEYS = ["settings", "state", "directoryHandle", "directoryTargets", "writeIntent"];
  const UNKNOWN = "UNKNOWN";

  function failure(reason) {
    return Object.assign(new Error(reason), { diagnosticReason: reason });
  }

  function closeOnStop(signal, run, stop) {
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop, { once: true });
    run(() => signal.removeEventListener("abort", stop));
  }

  function bounded(operation, signal) {
    return new Promise((resolve, reject) => {
      closeOnStop(signal, (remove) => {
        Promise.resolve().then(operation).then(resolve, reject).finally(remove);
      }, () => reject(failure("STOPPED")));
    });
  }

  function openExisting(engine, signal, expectedVersion) {
    return new Promise((resolve, reject) => {
      let abandoned = false;
      closeOnStop(signal, (remove) => {
        const request = engine.open(DATABASE);
        request.onblocked = () => {
          abandoned = true;
          remove();
          reject(failure("CONNECTION_BLOCKED"));
        };
        request.onupgradeneeded = () => {
          request.transaction.abort();
          reject(failure("UPGRADE_ABORTED"));
        };
        request.onerror = () => { remove(); reject(failure("OPEN_FAILED")); };
        request.onsuccess = () => {
          remove();
          const db = request.result;
          if (abandoned || signal.aborted || db.version !== expectedVersion) {
            db.close();
            reject(failure("VERSION_CHANGED"));
            return;
          }
          resolve(db);
        };
      }, () => reject(failure("STOPPED")));
    });
  }

  function snapshotDatabase(db, signal) {
    return new Promise((resolve, reject) => {
      let tx;
      closeOnStop(signal, (remove) => {
        tx = db.transaction(STORES, "readonly");
        const counts = {};
        const config = {};
        let trash = 0;
        let conflicts = 0;
        db.onversionchange = () => { db.close(); reject(failure("VERSION_CHANGED")); };
        tx.onabort = () => { remove(); reject(failure("READ_ABORTED")); };
        tx.oncomplete = () => { remove(); resolve({ counts, config, trash, conflicts }); };
        for (const name of STORES) {
          const store = tx.objectStore(name);
          const count = store.count();
          count.onsuccess = () => { counts[name] = count.result; };
          if (name === "local-config") {
            for (const key of CONFIG_KEYS) {
              const row = store.get(key);
              row.onsuccess = () => { config[key] = row.result?.value; };
            }
          }
          if (name === "notes" || name === "note-conflicts") {
            const request = store.openCursor();
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) return;
              if (name === "notes" && cursor.value?.deletedAt) trash += 1;
              if (name === "note-conflicts" && cursor.value?.kind === "memo-conflict-draft" && !cursor.value.resolvedAt) conflicts += 1;
              cursor.continue();
            };
          }
        }
      }, () => {
        try { tx?.abort(); } catch (_) {}
        reject(failure("STOPPED"));
      });
    });
  }

  async function inspectStorage({ signal, globals = scope } = {}) {
    const result = { schema: 1, appVersion: APP_VERSION, observedAt: new Date().toISOString(), status: "BLOCKED",
      database: { exists: UNKNOWN, version: UNKNOWN }, unsavedOtherTabs: UNKNOWN, externalFolderContents: UNKNOWN,
      consistency: "時点の観測。別タブのメモリや監査後の変更は観測できません。" };
    if (!signal) return { ...result, reason: "STOP_CONTROL_UNAVAILABLE" };
    const allowedHost = ["127.0.0.1", "localhost", "[::1]"].includes(globals.location?.hostname);
    if (!allowedHost || globals.top !== globals.self) return { ...result, reason: "ISOLATED_ORIGIN_REQUIRED" };
    const worker = globals.navigator?.serviceWorker;
    const engine = globals.indexedDB;
    async function verifyWorkerScope() {
      if (!worker) return;
      if (worker.controller || typeof worker.getRegistrations !== "function") throw failure("SERVICE_WORKER_SCOPE");
      const registrations = await bounded(() => worker.getRegistrations(), signal);
      if (worker.controller || registrations.length) throw failure("SERVICE_WORKER_SCOPE");
    }
    let db;
    try {
      await verifyWorkerScope();
      if (typeof engine?.databases !== "function") throw failure("DATABASE_LIST_UNAVAILABLE");
      const matches = (await bounded(() => engine.databases(), signal)).filter(({ name }) => name === DATABASE);
      result.database.exists = matches.length === 1;
      if (!matches.length) throw failure("DATABASE_MISSING");
      if (matches.length !== 1) throw failure("DATABASE_LIST_AMBIGUOUS");
      result.database.version = matches[0].version;
      if (!SUPPORTED_VERSIONS.includes(matches[0].version)) throw failure("SCHEMA_VERSION_MISMATCH");
      await verifyWorkerScope();
      db = await openExisting(engine, signal, matches[0].version);
      const names = [...db.objectStoreNames];
      result.database.stores = Object.fromEntries(STORES.map((name) => [name, names.includes(name)]));
      if (STORES.some((name) => !names.includes(name))) throw failure("STORE_MISSING");
      const { counts, config, trash, conflicts } = await snapshotDatabase(db, signal);
      result.counts = { ...counts, trash, conflicts };
      const registry = config.directoryTargets;
      const target = registry && Array.isArray(registry.folders)
        ? registry.folders.find((item) => item.id === registry.activeId)?.handle
        : config.directoryHandle;
      const mode = config.state?.status;
      result.save = {
        enabled: typeof config.settings?.enabled === "boolean" ? config.settings.enabled : UNKNOWN,
        targetPresent: Boolean(target), pending: typeof config.state?.pendingChanges === "boolean" ? config.state.pendingChanges : UNKNOWN,
        conflict: mode === "conflict" || conflicts > 0 ? true : UNKNOWN,
        outcome: config.writeIntent ? UNKNOWN : mode === "saved" ? "STORED_SAVED_STATUS" : UNKNOWN,
        permission: UNKNOWN
      };
      if (typeof target?.queryPermission === "function") {
        try {
          const permission = await bounded(() => target.queryPermission({ mode: "readwrite" }), signal);
          if (["granted", "denied", "prompt"].includes(permission)) result.save.permission = permission;
        } catch (_) { if (signal.aborted) throw failure("STOPPED"); }
      }
      if (signal.aborted) throw failure("STOPPED");
      await verifyWorkerScope();
      return { ...result, status: "OBSERVED" };
    } catch (error) {
      const stopReason = ["USER_CANCELLED", "TIMEOUT", "VISIBILITY_CHANGED", "PAGE_EXIT"].includes(signal.reason)
        ? signal.reason : "STOPPED";
      const reason = signal.aborted ? stopReason : error?.diagnosticReason || "READ_UNAVAILABLE";
      return { ...result, reason };
    } finally {
      db?.close();
    }
  }

  async function inspectBackup(file) {
    try {
      if (file.size > 100 * 1024 * 1024) return { status: "BLOCKED", reason: "SIZE_LIMIT" };
      if (/\.json$/i.test(file.name)) {
        const data = JSON.parse(await file.text());
        if (data?.format !== "memo-nexus-emergency-readonly" || data.version !== 1) return { status: "UNKNOWN", reason: "FORMAT_UNRECOGNIZED" };
        const stores = Object.fromEntries(STORES.filter((name) => name !== "local-config").map((name) => {
          const status = data.statuses?.[name];
          const records = data.stores?.[name];
          return [name, ["collected", "memory_snapshot_only"].includes(status) && Array.isArray(records)
            ? { status, count: records.length } : { status: UNKNOWN }];
        }));
        return { status: "INVENTORY_ONLY", format: "emergency-json", stores };
      }
      const inspect = scope.MemoNexusBackupBundleUtils?.inspectPortableBackup;
      const parse = scope.MemoNexusMarkdownBundleUtils?.parseStoredZipEntries;
      if (!inspect || !parse) return { status: "BLOCKED", reason: "STRICT_ZIP_VALIDATOR_UNAVAILABLE" };
      const entries = parse(new Uint8Array(await file.arrayBuffer()));
      await scope.MemoNexusBackupBundleUtils.verifyPortableFiles(entries);
      const { notes, attachments, collections, tags, deletionCount, settings } = inspect(entries);
      return { status: "INVENTORY_ONLY", format: "portable-zip", notes, attachments, collections, tags, deletionCount, settings };
    } catch (_) {
      return { status: "BLOCKED", reason: "INVALID_BACKUP" };
    }
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { inspectStorage, inspectBackup };
  const doc = scope.document;
  if (!doc) return;
  const start = doc.getElementById("inspect-storage");
  const cancel = doc.getElementById("cancel-inspection");
  const fileInput = doc.getElementById("inspect-backup");
  const output = doc.getElementById("diagnostic-result");
  const download = doc.getElementById("download-diagnostics");
  const report = {};
  let run;
  let fileGeneration = 0;
  const render = () => {
    output.textContent = JSON.stringify(report, null, 2);
    download.disabled = false;
  };
  const stop = (reason) => { run?.abort(reason); };
  start.addEventListener("click", async () => {
    if (run || doc.visibilityState !== "visible") return;
    run = new AbortController();
    const timeout = setTimeout(() => stop("TIMEOUT"), 5000);
    start.disabled = true;
    cancel.disabled = false;
    try {
      report.storage = await inspectStorage({ signal: run.signal });
      render();
    } finally {
      clearTimeout(timeout);
      run = null;
      start.disabled = false;
      cancel.disabled = true;
    }
  });
  cancel.addEventListener("click", () => stop("USER_CANCELLED"));
  doc.addEventListener("visibilitychange", () => { if (doc.hidden) stop("VISIBILITY_CHANGED"); });
  scope.addEventListener("pagehide", () => { fileGeneration += 1; stop("PAGE_EXIT"); });
  fileInput.addEventListener("change", async () => {
    const generation = ++fileGeneration;
    const file = fileInput.files?.[0];
    if (!file) return;
    const result = await inspectBackup(file);
    if (generation !== fileGeneration) return;
    report.backup = result;
    render();
  });
  download.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const anchor = doc.createElement("a");
    anchor.href = url;
    anchor.download = "memo-nexus-storage-diagnostics.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
})(typeof window !== "undefined" ? window : globalThis);
