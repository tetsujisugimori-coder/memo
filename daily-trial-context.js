(function (scope) {
  const enabled = location.protocol === "http:" && location.hostname === "127.0.0.1" &&
    location.pathname.startsWith("/__memo_daily_trial__/");
  if (!enabled) return;
  const pointerKey = "memo-nexus-daily-trial-pointer-v1";
  const initialName = "memo-nexus-daily-trial-initial";
  const isolationName = "memo-nexus-isolated-restore-v1";
  const stagingWitness = "daily-trial-staging-started";
  const validBank = (value) => value === initialName || /^memo-nexus-daily-trial-[\da-f-]{36}$/.test(value);
  function pointer() {
    const raw = localStorage.getItem(pointerKey);
    if (raw === null) return { bank: initialName };
    const value = JSON.parse(raw);
    if (!validBank(value?.bank) || (value?.pending && !validBank(value.pending.previous)))
      throw new Error("試験DBの接続先を確認できません。");
    return value;
  }
  async function requireReference() {
    if (!indexedDB.databases) throw new Error("試験DBの状態を確認できません。");
    const databases = await indexedDB.databases();
    if (localStorage.getItem(pointerKey) === null &&
        (databases.some(({ name }) => validBank(name) && name !== initialName) ||
         (databases.some(({ name }) => name === isolationName) && await readStagingWitness()))) {
      throw new Error("試験DBの切替記録が見つかりません。両方のDBと退避物を保持してください。");
    }
    return databases;
  }
  function readStagingWitness() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(isolationName);
      open.onupgradeneeded = () => open.transaction.abort();
      open.onerror = () => reject(new Error("隔離復旧の履歴を読めません。"));
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(["control", "checkpoints"], "readonly");
          const read = tx.objectStore("control").get(stagingWitness);
          const oldCheckpoints = tx.objectStore("checkpoints").count(IDBKeyRange.bound("daily-trial-", "daily-trial-\uffff"));
          tx.oncomplete = () => { db.close(); resolve(read.result !== undefined || oldCheckpoints.result > 0); };
          tx.onabort = () => { db.close(); reject(new Error("隔離復旧の履歴を読めません。")); };
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    });
  }
  function workingName() {
    const current = pointer();
    if (current.pending) throw new Error("SAVE_UNKNOWN: 試験DB反映画面から読戻しを再確認してください。");
    return current.bank;
  }
  const draftKey = (bank) => "memo-nexus-current-draft:" + bank;
  const recoveryMetadataKey = "trial-recovery-v1";
  scope.MemoNexusDailyTrial = Object.freeze({ enabled, initialName, isolationName, stagingWitness,
    pointer, workingName, validBank, pointerKey, draftKey, recoveryMetadataKey, requireReference });
})(globalThis);
