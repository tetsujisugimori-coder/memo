(function initLocalFsAdapter(globalScope) {
  "use strict";

  function supportStatus(scope = globalScope) {
    const host = String(scope?.location?.hostname || "");
    const secure = scope?.isSecureContext !== false || host === "localhost" || host === "127.0.0.1";
    if (!secure) return { supported: false, reason: "ローカルフォルダ保存はHTTPSまたはlocalhostで利用できます。" };
    if (typeof scope?.showDirectoryPicker !== "function") return { supported: false, reason: "このブラウザはローカルフォルダ保存に対応していません。Markdown ZIPの書出し・取込を利用してください。" };
    return { supported: true, reason: "" };
  }

  async function selectDirectory(scope = globalScope) {
    return scope.showDirectoryPicker({ mode: "readwrite" });
  }

  async function queryPermission(handle, mode = "readwrite") {
    // Missing permission API is UNKNOWN, never implicit authorization to write.
    if (!handle?.queryPermission) return "prompt";
    return handle.queryPermission({ mode });
  }

  async function requestPermission(handle, mode = "readwrite") {
    if (!handle?.requestPermission) return "denied";
    return handle.requestPermission({ mode });
  }

  async function resolveWorkspaceRoot(selectedHandle, create = true) {
    if (!selectedHandle) throw new Error("ローカル保存フォルダが選択されていません");
    if (String(selectedHandle.name || "").toLocaleLowerCase() === "memo-nexus") return selectedHandle;
    return selectedHandle.getDirectoryHandle("Memo-Nexus", { create });
  }

  async function ensureWorkspaceLayout(selectedHandle, assertCurrent = () => {}) {
    assertCurrent();
    const root = await resolveWorkspaceRoot(selectedHandle, true);
    assertCurrent();
    const notes = await root.getDirectoryHandle("notes", { create: true });
    assertCurrent();
    const assets = await root.getDirectoryHandle("assets", { create: true });
    assertCurrent();
    const inbox = await root.getDirectoryHandle("inbox", { create: true });
    return { root, notes, assets, inbox };
  }

  function safeSegments(path) {
    const segments = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
    if (!segments.length || segments.includes("..")) throw new Error("安全でないローカルパスです");
    return segments;
  }

  async function directoryAt(root, segments, create = false, assertCurrent = () => {}) {
    let current = root;
    for (const segment of segments) {
      assertCurrent();
      current = await current.getDirectoryHandle(segment, { create });
    }
    return current;
  }

  async function writeFile(root, path, content, assertCurrent = () => {}) {
    const segments = safeSegments(path);
    const fileName = segments.pop();
    const directory = await directoryAt(root, segments, true, assertCurrent);
    assertCurrent();
    const fileHandle = await directory.getFileHandle(fileName, { create: true });
    assertCurrent();
    const writable = await fileHandle.createWritable();
    try {
      assertCurrent();
      await writable.write(content);
      assertCurrent();
      await writable.close();
    } catch (error) {
      if (typeof writable.abort === "function") await writable.abort().catch(() => {});
      throw error;
    }
    return fileHandle;
  }

  async function readFile(root, path) {
    const segments = safeSegments(path);
    const fileName = segments.pop();
    const directory = await directoryAt(root, segments, false);
    return (await directory.getFileHandle(fileName)).getFile();
  }

  async function readText(root, path) {
    return (await readFile(root, path)).text();
  }

  async function readJson(root, path, fallback) {
    try { return JSON.parse(await readText(root, path)); }
    catch (error) {
      if (error?.name === "NotFoundError") return fallback;
      throw error;
    }
  }

  async function writeJson(root, path, value, assertCurrent) {
    return writeFile(root, path, `${JSON.stringify(value, null, 2)}\n`, assertCurrent);
  }

  async function collectMarkdown(directory, prefix, results) {
    if (!directory?.values) return;
    for await (const handle of directory.values()) {
      if (handle.kind === "file" && /\.md$/i.test(handle.name)) {
        const file = await handle.getFile();
        results.push({ path: `${prefix}${handle.name}`, name: handle.name, file, handle });
      }
    }
  }

  async function scanMarkdownFiles(selectedHandle) {
    const root = await resolveWorkspaceRoot(selectedHandle, false).catch(() => null);
    const results = [];
    await collectMarkdown(selectedHandle, "", results);
    if (root) {
      for (const name of ["inbox", "notes"]) {
        try { await collectMarkdown(await root.getDirectoryHandle(name), `${name}/`, results); }
        catch (error) { if (error?.name !== "NotFoundError") throw error; }
      }
    }
    return results.filter((item, index, all) => all.findIndex((candidate) => candidate.path === item.path && candidate.file.lastModified === item.file.lastModified) === index);
  }

  function configStore(db, storeName, mode = "readonly") {
    return db.transaction(storeName, mode).objectStore(storeName);
  }

  function getConfig(db, storeName, key) {
    return new Promise((resolve, reject) => {
      const request = configStore(db, storeName).get(key);
      request.onsuccess = () => resolve(request.result?.value);
      request.onerror = () => reject(request.error);
    });
  }

  function putConfig(db, storeName, key, value, target) {
    if (target) {
      return runConfigTransaction(db, storeName, "readwrite", (_store, read, finish, put) => {
        read(TARGET_KEY, current => {
          checkTargetBinding(current, target.binding);
          read("state", state => read("writeIntent", intent => {
            const block = targetWriteBlock(state, intent);
            // Keep the existing durable failure. A current request may record
            // a newly uncertain outcome while its intent still exists.
            const recordsUnknown = key === "state" && value?.status === "save-unknown";
            if (block && !(block === "write-intent-pending" && recordsUnknown)) {
              throw Object.assign(new Error(), { code: block });
            }
            const commit = next => {
              put(key, next, "localTargetConfig");
              finish(next);
            };
            if (key === "state" && value?.status === "saved" && current?.activeId) {
              read(targetKey(current.activeId), exclusions => commit(withPendingExclusions(value, targetExclusions(exclusions).pending)));
            } else {
              commit(value);
            }
          }));
        });
      });
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).put({ key, value });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function deleteConfig(db, storeName, key) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).delete(key);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }


  const TARGET_KEY = "directoryTargets";
  const LEGACY_EXCLUSIONS_KEY = "pendingExclusions";
  const LEGACY_HANDLE_KEY = "directoryHandle";

  function targetKey(id) {
    return LEGACY_EXCLUSIONS_KEY + ":" + id;
  }

  function targetError() {
    return Object.assign(new Error("別のタブで保存先が変更されました。ページを再読み込みしてください。"), { code: "local-target-changed" });
  }

  function checkTargetBinding(current, expected) {
    if (current?.activeId !== expected?.activeId || current?.epoch !== expected?.epoch) throw targetError();
  }

  function configStage(error, stage) {
    return Object.assign(new Error(), { name: error?.name || "Error", code: error?.code, localConfigStage: stage });
  }

  function targetWriteBlock(state, intent) {
    if (["save-unknown", "saving"].includes(state?.status)) return "write-outcome-unknown";
    return intent !== undefined ? "write-intent-pending" : "";
  }

  function checkTargetWriteState(state, intent) {
    const code = targetWriteBlock(state, intent);
    if (code) throw Object.assign(new Error(), { code });
  }

  function runConfigTransaction(db, storeName, mode, work) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      let result;
      let failure;
      const abort = error => { failure = error; tx.abort(); };
      const read = (key, callback) => {
        let request;
        try { request = tx.objectStore(storeName).get(key); }
        catch (error) { throw configStage(error, "localConfigRead:" + key); }
        request.onerror = () => { failure ??= configStage(request.error, "localConfigRead:" + key); };
        request.onsuccess = () => {
          try { callback(request.result?.value); } catch (error) { abort(error); }
        };
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error("保存設定の処理を中止しました"));
      const put = (key, value, stage) => {
        let request;
        try { request = tx.objectStore(storeName).put({ key, value }); }
        catch (error) { throw configStage(error, stage); }
        request.onerror = () => { failure ??= configStage(request.error, stage); };
      };
      try { work(tx.objectStore(storeName), read, value => { result = value; }, put); }
      catch (error) { abort(error); }
    });
  }

  function validateExclusionPaths(paths) {
    if (!Array.isArray(paths) || paths.some(path => typeof path !== "string" || !path)) {
      throw new Error("除外設定を読み取れませんでした");
    }
    return paths;
  }

  function targetExclusions(value) {
    return {
      pending: validateExclusionPaths(value?.pending ?? []),
      committed: validateExclusionPaths(value?.committed ?? [])
    };
  }

  function withPendingExclusions(state, pending) {
    return state.status === "saved" && pending.length
      ? { ...state, status: "pending", pendingChanges: true }
      : state;
  }

  async function initializeLocalTarget(db, storeName) {
    let legacyHandle;
    const config = {};
    try {
      return await runConfigTransaction(db, storeName, "readwrite", (_store, read, finish, put) => {
        // A folder switch writes these records together. Read them alongside
        // the target and exclusions so startup cannot mix two generations.
        read("settings", settings => { config.settings = settings; });
        read("state", storedState => { config.storedState = storedState; });
        read("writeIntent", intent => {
          const writeBlock = targetWriteBlock(config.storedState, intent);
          if (writeBlock) { finish({ ...config, writeBlock }); return; }
          read(TARGET_KEY, registry => {
            if (registry !== undefined) {
              if (!registry || !Array.isArray(registry.folders) || !registry.epoch) throw configStage(null, "localConfigRead:directoryTargets");
              const handle = registry.folders.find(folder => folder.id === registry.activeId)?.handle ?? null;
              const target = { ...config, handle, binding: registry };
              if (registry.activeId) read(targetKey(registry.activeId), value => finish({ ...target, exclusions: targetExclusions(value) }));
              else finish(target);
              return;
            }
            read(LEGACY_HANDLE_KEY, handle => {
              if (handle === undefined) { finish({ ...config, handle: null, binding: null }); return; }
              if (handle?.kind !== "directory") throw configStage(null, "localConfigRead:directoryHandle");
              read(LEGACY_EXCLUSIONS_KEY, value => {
                const pending = validateExclusionPaths(value ?? []);
                const activeId = crypto.randomUUID();
                const binding = { activeId, epoch: crypto.randomUUID(), folders: [{ id: activeId, handle }] };
                const exclusions = { pending, committed: [] };
                legacyHandle = handle;
                put(TARGET_KEY, binding, "legacyTargetRegistration");
                if (pending.length) put(targetKey(activeId), exclusions, "legacyExclusionsRegistration");
                finish({ ...config, handle, binding, exclusions });
              });
            });
          });
        });
      });
    } catch (error) {
      // The transaction has aborted and the old reference/exclusions were readable.
      if (legacyHandle && error.localConfigStage === "legacyTargetRegistration"
          && ["DataError", "DataCloneError"].includes(error.name)) {
        return { ...config, handle: null, binding: null, legacyHandle, migrationError: error };
      }
      throw error;
    }
  }

  async function selectLocalTarget(db, storeName, handle, sameEntry, isCurrent, expected, { legacyHandle, updateSettings = false } = {}) {
    const previous = expected === undefined ? await getConfig(db, storeName, TARGET_KEY) : expected;
    const folders = [...(previous?.folders ?? [])];
    // Keep a legacy reference outside the registry until a new grant for that
    // entry is available. A different folder must not inherit its exclusions.
    let legacyId = previous?.legacyId ?? (legacyHandle ? crypto.randomUUID() : null);
    const legacy = legacyHandle ?? (legacyId ? await getConfig(db, storeName, LEGACY_HANDLE_KEY) : null);
    if (legacyId && legacy?.kind !== "directory") throw configStage(null, "localConfigRead:directoryHandle");
    let activeId = null;
    if (handle) {
      for (const folder of folders) {
        if (await sameEntry(folder.handle, handle)) { activeId = folder.id; break; }
        if (!isCurrent()) throw targetError();
      }
      if (activeId) {
        folders[folders.findIndex(folder => folder.id === activeId)] = { id: activeId, handle };
      } else {
        const matchesLegacy = legacyId && await sameEntry(legacy, handle);
        activeId = matchesLegacy ? legacyId : crypto.randomUUID();
        if (matchesLegacy) legacyId = null;
        folders.push({ id: activeId, handle });
      }
    }
    return runConfigTransaction(db, storeName, "readwrite", (store, read, finish, put) => {
      read(TARGET_KEY, current => {
        if (!isCurrent()) throw targetError();
        checkTargetBinding(current, previous);
        read("state", state => read("writeIntent", intent => {
          checkTargetWriteState(state, intent);
          const commit = exclusions => {
            if (!isCurrent()) throw targetError();
            const binding = { activeId, folders, epoch: crypto.randomUUID(), ...(legacyId ? { legacyId } : {}) };
            const sameTarget = activeId === previous?.activeId || (legacyHandle && !legacyId);
            const nextState = {
              ...state, status: handle ? "pending" : "unconfigured", pendingChanges: Boolean(handle),
              directoryName: handle?.name || "", lastSuccessAt: sameTarget ? state?.lastSuccessAt ?? null : null,
              errorCode: "", errorMessage: "", requiresUserAction: false
            };
            const stage = "localTargetRegistration";
            put(TARGET_KEY, binding, stage);
            if (!legacyId && !legacyHandle) {
              if (handle) put(LEGACY_HANDLE_KEY, handle, stage);
              else store.delete(LEGACY_HANDLE_KEY);
            }
            if (legacyHandle && exclusions.legacyPending.length) {
              put(targetKey(legacyId ?? activeId), { pending: exclusions.legacyPending, committed: [] }, "localTargetExclusions");
            }
            if (updateSettings) {
              put("settings", { enabled: Boolean(handle) }, "localTargetSettings");
              put("state", nextState, "localTargetState");
            }
            finish({ binding, pending: exclusions.pending, state: nextState });
          };
          if (legacyHandle) {
            read(LEGACY_HANDLE_KEY, stored => {
              if (stored?.kind !== "directory") throw configStage(null, "localConfigRead:directoryHandle");
              read(LEGACY_EXCLUSIONS_KEY, value => {
                const legacyPending = validateExclusionPaths(value ?? []);
                commit({ legacyPending, pending: legacyId ? [] : legacyPending });
              });
            });
          } else if (!previous) {
            read(LEGACY_HANDLE_KEY, stored => {
              if (stored !== undefined) throw targetError();
              commit({ pending: [] });
            });
          } else if (activeId) {
            read(targetKey(activeId), value => commit(targetExclusions(value)));
          } else {
            commit({ pending: [] });
          }
        }));
      });
    });
  }

  function verifyLocalTarget(db, storeName, binding) {
    return runConfigTransaction(db, storeName, "readonly", (_store, read, finish) => {
      read(TARGET_KEY, current => {
        if (!binding?.activeId) throw targetError();
        checkTargetBinding(current, binding);
        read("state", state => read("writeIntent", intent => {
          checkTargetWriteState(state, intent);
          finish(state);
        }));
      });
    });
  }

  // Use the caller's transaction so an exclusion or folder change cannot commit between
  // the guard and the note/attachment writes that follow it.
  function readTargetExclusions(transaction, storeName, binding, onResult, onFailure) {
    const store = transaction.objectStore(storeName);
    const target = store.get(TARGET_KEY);
    target.onsuccess = () => {
      try {
        if (!binding?.activeId || target.result?.value?.activeId !== binding.activeId
            || target.result?.value?.epoch !== binding.epoch) throw targetError();
        const request = store.get(targetKey(binding.activeId));
        request.onsuccess = () => {
          try { onResult(targetExclusions(request.result?.value)); }
          catch (error) { onFailure(error); }
        };
      } catch (error) { onFailure(error); }
    };
  }

  function getTargetExclusions(db, storeName, binding) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      tx.onabort = () => reject(tx.error || new Error("除外設定を読み取れませんでした"));
      readTargetExclusions(tx, storeName, binding, resolve, reject);
    });
  }

  // The scoped acknowledgement removes only paths included in the durable file write.
  // Keep them visible to a restore whose scan read an older sync-state.json.
  function updatePendingExclusions(db, storeName, { append = [], remove = [], binding } = {}) {
    if (!binding) {
      return runConfigTransaction(db, storeName, "readwrite", (store, read, finish) => {
        read(LEGACY_EXCLUSIONS_KEY, value => {
          const paths = new Set(validateExclusionPaths(value ?? []));
          for (const path of remove) paths.delete(path);
          for (const path of validateExclusionPaths(append)) paths.add(path);
          const next = [...paths];
          if (next.length) store.put({ key: LEGACY_EXCLUSIONS_KEY, value: next });
          else store.delete(LEGACY_EXCLUSIONS_KEY);
          finish(next);
        });
      });
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      let next, failure;
      tx.onabort = () => reject(failure || tx.error || new Error("除外設定を更新できませんでした"));
      tx.oncomplete = () => resolve(next);
      readTargetExclusions(tx, storeName, binding, previous => {
        const committed = new Set(previous.committed);
        const pending = new Set(previous.pending);
        for (const path of remove) {
          pending.delete(path);
          committed.add(path);
        }
        for (const path of validateExclusionPaths(append)) {
          if (!committed.has(path)) pending.add(path);
        }
        next = [...pending];
        tx.objectStore(storeName).put({ key: targetKey(binding.activeId), value: { pending: next, committed: [...committed] } });
        if (next.some(path => !previous.pending.includes(path))) {
          const store = tx.objectStore(storeName);
          const request = store.get("state");
          request.onsuccess = () => {
            const state = request.result?.value;
            if (state && !state.pendingChanges && state.status !== "save-unknown") {
              store.put({ key: "state", value: {
                ...state, status: state.status === "saved" ? "pending" : state.status, pendingChanges: true
              } });
            }
          };
        }
      }, error => { failure = error; tx.abort(); });
    });
  }

  function updateWriteIntent(db, storeName, owner, acquire, binding, completion) {
    if (binding !== undefined) {
      return runConfigTransaction(db, storeName, "readwrite", (store, read, finish, put) => {
        read(TARGET_KEY, current => {
          if (!binding?.activeId) throw targetError();
          checkTargetBinding(current, binding);
          read("state", state => read("writeIntent", intent => {
            const block = targetWriteBlock(state, intent);
            if (block === "write-outcome-unknown") throw Object.assign(new Error(), { code: block });
            if (acquire) {
              if (intent !== undefined) { finish(false); return; }
              read("generationReadOnly:" + binding.activeId, retired => {
                if (retired) throw Object.assign(new Error("旧保存先は読み取り専用です。新規の空フォルダーに世代を保存してください。"), {code:"local-generation-retired"});
                read("settings", settings => {
                  if (settings?.enabled !== true) { finish(false); return; }
                  store.add({ key: "writeIntent", value: owner });
                  finish(true);
                });
              });
            } else {
              if (intent !== owner) { finish(false); return; }
              if (!completion) {
                store.delete("writeIntent");
                finish(true);
                return;
              }
              read(targetKey(binding.activeId), value => {
                const { pending } = targetExclusions(value);
                const completedState = withPendingExclusions(completion, pending);
                put("state", completedState, "localWriteCompletion");
                store.delete("writeIntent");
                finish({ state: completedState, pending });
              });
            }
          }));
        });
      });
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      const key = "writeIntent";
      const request = store.get(key);
      let changed = false;
      request.onsuccess = () => {
        if (acquire && !request.result) {
          store.add({ key, value: owner });
          changed = true;
        } else if (!acquire && request.result?.value === owner) {
          store.delete(key);
          changed = true;
        }
      };
      transaction.oncomplete = () => resolve(changed);
      transaction.onerror = () => reject(transaction.error || new Error("Write intent transaction failed"));
      transaction.onabort = () => reject(transaction.error || new Error("Write intent transaction aborted"));
    });
  }

  const api = {
    targetTransactionsVersion: 1,
    claimWriteIntent: (db, storeName, owner, binding) => updateWriteIntent(db, storeName, owner, true, binding),
    completeWriteIntent: (db, storeName, owner, binding, completion) => updateWriteIntent(db, storeName, owner, false, binding, completion),
    appendPendingExclusion: (db, storeName, path, binding) => updatePendingExclusions(db, storeName, { append: [path], binding }),
    removePendingExclusions: (db, storeName, paths, binding) => updatePendingExclusions(db, storeName, { remove: paths, binding }),
    initializeLocalTarget, selectLocalTarget, verifyLocalTarget, targetWriteBlock, getTargetExclusions, readTargetExclusions,
    deleteConfig, ensureWorkspaceLayout, getConfig, putConfig, queryPermission, readFile, readJson,
    readText, requestPermission, resolveWorkspaceRoot, scanMarkdownFiles, selectDirectory,
    supportStatus, writeFile, writeJson
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusLocalFsAdapter = api;
})(typeof window !== "undefined" ? window : globalThis);
