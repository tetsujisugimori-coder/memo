(function (scope) {
  const enabled = location.protocol === "http:" && location.hostname === "127.0.0.1" &&
    location.pathname.startsWith("/__memo_daily_trial__/");
  if (!enabled) return;
  const pointerKey = "memo-nexus-daily-trial-pointer-v1";
  const initialName = "memo-nexus-daily-trial-initial";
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
        databases.some(({ name }) => validBank(name) && name !== initialName)) {
      throw new Error("試験DBの切替記録が見つかりません。両方のDBと退避物を保持してください。");
    }
    return databases;
  }
  function workingName() {
    const current = pointer();
    if (current.pending) throw new Error("SAVE_UNKNOWN: 試験DB反映画面から読戻しを再確認してください。");
    return current.bank;
  }
  const draftKey = (bank) => "memo-nexus-current-draft:" + bank;
  const recoveryMetadataKey = "trial-recovery-v1";
  scope.MemoNexusDailyTrial = Object.freeze({ enabled, initialName, pointer, workingName, validBank, pointerKey, draftKey, recoveryMetadataKey, requireReference });
})(globalThis);
