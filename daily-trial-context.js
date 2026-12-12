(function (scope) {
  const enabled = location.protocol === "http:" && location.hostname === "127.0.0.1" &&
    location.pathname.startsWith("/__memo_daily_trial__/");
  if (!enabled) return;
  const protectedTrialOrigin = "http://127.0.0.1:48722";
  const protectedOrigin = location.origin === protectedTrialOrigin;
  const pointerKey = "memo-nexus-daily-trial-pointer-v1";
  const initialName = "memo-nexus-daily-trial-initial";
  const isolationName = "memo-nexus-isolated-restore-v1";
  const stagingWitness = "daily-trial-staging-started";
  const switchHead = "daily-trial-switch-head-v1";
  const editorTransferKey = "protected-editor-transfer-v1";
  const editorActivationKey = "protected-editor-activation-v1";
  const retain = "両方の試験DBと退避物を保持してください。";
  const validBank = (value) => value === initialName || /^memo-nexus-daily-trial-[\da-f-]{36}$/.test(value);
  function parsePointer(raw) {
    if (raw === null) return { bank: initialName };
    let value;
    try { value = JSON.parse(raw); }
    catch { throw new Error("試験DBの切替記録を読めません。" + retain); }
    if (!validBank(value?.bank) || (value?.pending && !validBank(value.pending.previous)))
      throw new Error("試験DBの切替記録の接続先を確認できません。" + retain);
    return value;
  }
  async function requireReference() {
    if (!indexedDB.databases) throw new Error("試験DBの状態を確認できません。");
    const raw = localStorage.getItem(pointerKey);
    const pointer = parsePointer(raw);
    const databases = await indexedDB.databases();
    const { head, staged, transfer, activation } = databases.some(({ name }) => name === isolationName) ? await readControl() : {};
    if (localStorage.getItem(pointerKey) !== raw)
      throw new Error("照合中に試験DBの切替記録が変わりました。" + retain);
    if (protectedOrigin && (transfer !== undefined || activation !== undefined)) {
      if (raw !== null || head !== undefined || databases.some(({ name }) => name === initialName) ||
          !/^[\da-f-]{36}$/.test(transfer?.ticket) ||
          !["requested", "isolated", "staging", "prepared", "held", "active"].includes(transfer.phase))
        throw new Error("保護試験DBの移行記録が一致しません。" + retain);
      if (transfer.phase !== "active") {
        if (activation !== undefined) throw new Error("保護試験DBの確定受領票が一致しません。" + retain);
        return { databases, pointer: { bank: initialName, pendingTransfer: true }, raw, generation: null, transfer };
      }
      if (JSON.stringify(transfer) !== JSON.stringify(activation))
        throw new Error("保護試験DBの確定受領票が一致しません。" + retain);
      if (transfer.generation !== 1 || transfer.bank === initialName || !validBank(transfer.bank) ||
          !databases.some(({ name, version }) => name === transfer.bank && version === 8))
        throw new Error("確定した保護試験DBが見つかりません。" + retain);
      return { databases, pointer: { bank: transfer.bank, generation: transfer.generation }, raw,
        generation: transfer.generation, transfer };
    }
    if (head !== undefined) {
      if (raw === null) throw new Error("試験DBの切替記録が見つかりません。" + retain);
      if (!Number.isSafeInteger(head?.generation) || head.generation < 0 ||
          head.generation !== pointer.generation || head.raw !== raw)
        throw new Error("試験DBの切替記録が隔離履歴と一致しません。" + retain);
    } else if (staged || databases.some(({ name }) => validBank(name) && name !== initialName) ||
               pointer.bank !== initialName || Object.keys(pointer).length !== 1) {
      throw new Error("最新の試験DBの切替記録を確認できません。" + retain);
    }
    if (head !== undefined && !databases.some(({ name }) => name === pointer.bank))
      throw new Error("試験DBが見つかりません。" + retain);
    return { databases, pointer, raw, generation: head?.generation ?? null };
  }
  function readControl() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(isolationName);
      open.onupgradeneeded = () => open.transaction.abort();
      open.onerror = () => reject(new Error("隔離復旧の履歴を読めません。"));
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(["control", "checkpoints"], "readonly");
          const control = tx.objectStore("control");
          const head = control.get(switchHead);
          const read = control.get(stagingWitness);
          const transfer = protectedOrigin ? control.get(editorTransferKey) : null;
          const activation = protectedOrigin ? control.get(editorActivationKey) : null;
          const oldCheckpoints = tx.objectStore("checkpoints").count(IDBKeyRange.bound("daily-trial-", "daily-trial-\uffff"));
          tx.oncomplete = () => {
            db.close();
            resolve({ head: head.result, transfer: transfer?.result, activation: activation?.result,
              staged: read.result !== undefined || oldCheckpoints.result > 0,
              checkpoints: oldCheckpoints.result });
          };
          tx.onabort = () => { db.close(); reject(new Error("隔離復旧の履歴を読めません。")); };
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    });
  }
  function workingName(pointer) {
    if (pointer.pendingTransfer)
      throw new Error("保護試験DBへ移行中です。反映画面で移行結果を確認してください。");
    if (pointer.pending) throw new Error("SAVE_UNKNOWN: 試験DB反映画面から読戻しを再確認してください。");
    return pointer.bank;
  }

  async function inventory() {
    const databases = await indexedDB.databases();
    const checked = await requireReference().catch((error) => ({ error: error.message }));
    const { pointer, generation } = checked;
    const history = databases.some(({ name }) => name === isolationName) ? await readControl() : null;
    const banks = databases.filter(({ name }) => validBank(name)).map(({ name, version }) => {
      const state = checked.error ? "照合保留"
        : pointer.pending?.previous === name ? "切替前・保護対象"
        : pointer.bank === name ? (pointer.pending ? "確認待ち・保護対象" : "現行・保護対象")
        : pointer.previous === name ? "切替前・保護対象" : "用途照合待ち・保持";
      return { name, version, state };
    });
    const prefix = "memo-nexus-offline:/__memo_daily_trial__/:";
    const releases = (await caches.keys()).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    return { banks, generation, error: checked.error, checkpoints: history?.checkpoints, releases, estimate };
  }
  const draftKey = (bank) => "memo-nexus-current-draft:" + bank;
  const recoveryMetadataKey = "trial-recovery-v1";
  scope.MemoNexusDailyTrial = Object.freeze({ enabled, protectedOrigin, initialName, isolationName, stagingWitness,
    editorTransferKey, editorActivationKey,
    workingName, validBank, pointerKey, draftKey, recoveryMetadataKey, requireReference, switchHead, referenceVersion: 1, inventory });
})(globalThis);
