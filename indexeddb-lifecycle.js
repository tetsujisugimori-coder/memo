(function initIndexedDbLifecycle(globalScope) {
  "use strict";

  function openManagedDatabase({
    indexedDB,
    name,
    version,
    upgrade,
    onBlocked,
    onVersionChange,
    signal
  }) {
    return new Promise((resolve, reject) => {
      if (!indexedDB || typeof indexedDB.open !== "function") {
        reject(new Error("IndexedDBを利用できません"));
        return;
      }

      let request;
      try {
        request = indexedDB.open(name, version);
      } catch (error) {
        reject(error);
        return;
      }

      let upgradeError;
      const abortUpgrade = (error) => {
        upgradeError = error;
        request.transaction?.abort();
      };
      const stop = () => {
        if (request.transaction) abortUpgrade(new Error("データベース移行の待機期限を過ぎました"));
      };
      signal?.addEventListener("abort", stop, { once: true });
      request.onupgradeneeded = (event) => {
        if (signal?.aborted) { stop(); return; }
        try {
          if (typeof upgrade === "function") upgrade(request.result, event, request.transaction, abortUpgrade);
        } catch (error) { abortUpgrade(error); }
      };
      request.onblocked = (event) => {
        if (typeof onBlocked === "function") onBlocked(event);
      };
      request.onerror = () => {
        signal?.removeEventListener("abort", stop);
        reject(upgradeError || request.error || new Error("IndexedDBを開けませんでした"));
      };
      request.onsuccess = () => {
        const database = request.result;
        signal?.removeEventListener("abort", stop);
        if (signal?.aborted) { database.close(); reject(signal.reason); return; }
        database.onversionchange = (event) => {
          try {
            if (typeof onVersionChange === "function") onVersionChange(event, database);
          } finally {
            database.close();
          }
        };
        resolve(database);
      };
    });
  }

  async function runGuardedStartup({ start, onLoading, onReady, onFailure }) {
    if (typeof onLoading === "function") onLoading();
    try {
      const result = await start();
      if (typeof onReady === "function") onReady(result);
      return { ok: true, result };
    } catch (error) {
      if (typeof onFailure === "function") onFailure(error);
      return { ok: false, error };
    }
  }

  function startupFailureReason(error) {
    if (error?.name === "MigrationBlockedError") return error.message;
    if (error?.name === "VersionError") return "このタブより新しい保存形式が使われています。ページを再読み込みしてください。";
    if (error?.name === "QuotaExceededError") return "ブラウザの保存領域に空きがない可能性があります。";
    if (["InvalidStateError", "NotReadableError"].includes(error?.name)) return "ブラウザの保存領域を開けませんでした。別のタブを閉じてから再試行してください。";
    return "ブラウザ内の保存領域を開けませんでした。";
  }

  const api = { openManagedDatabase, runGuardedStartup, startupFailureReason };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusIndexedDbLifecycle = api;
})(typeof window !== "undefined" ? window : globalThis);
