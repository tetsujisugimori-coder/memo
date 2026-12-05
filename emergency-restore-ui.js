"use strict";
(() => {
  const fileInput = document.getElementById("emergencyFile");
  const preview = document.getElementById("restorePreview");
  const confirm = document.getElementById("restoreConfirm");
  const run = document.getElementById("restoreRun");
  const status = document.getElementById("restoreStatus");
  const restore = globalThis.MemoNexusEmergencyRestore;
  let selection = null;
  let confirmed = null;
  let generation = 0;
  let restoring = false;
  const isCurrent = (version, file) => generation === version && fileInput.files?.[0] === file;
  function updateRun() {
    run.disabled = restoring || !selection || confirmed !== selection || !confirm.checked;
  }
  fileInput.addEventListener("change", async () => {
    if (restoring) return;
    const version = ++generation;
    selection = null;
    confirmed = null;
    updateRun();
    confirm.checked = false;
    confirm.disabled = true;
    status.textContent = "";
    const file = fileInput.files?.[0];
    if (!file) { preview.textContent = "ファイル未選択"; return; }
    try {
      if (file.size > restore.MAX_JSON_BYTES) throw new Error("JSONファイルが256MiBの安全上限を超えています");
      preview.textContent = "選択したファイルを検証中です";
      const source = await file.text();
      if (!isCurrent(version, file)) return;
      const plan = restore.parseBackup(source);
      const destination = await restore.previewDestination(plan, indexedDB);
      if (!isCurrent(version, file)) return;
      selection = { version, file, plan };
      const counts = Object.entries(plan.groups).map(([name, records]) => name + ": " + records.length).join("\n");
      preview.textContent = "形式検証OK。候補合計 " + plan.total + " 件\n" + counts
        + "\n入力形式: " + (plan.legacy ? "旧緊急JSON（部分退避）" : "緊急JSON v1")
        + (plan.exportedAt ? "\n退避時刻: " + plan.exportedAt : "")
        + `\n復元先の同一ID ${destination.existing}件、本文またはタイトルの競合 ${destination.conflicts.length}件、完全削除済み ${destination.deleted}件。`
        + (destination.conflicts.length ? "\n競合ID: " + destination.conflicts.slice(0, 30).join("、") : "")
        + "\n元の完全性: " + plan.sourceCompleteness
        + "\n自動復元の対象外: local-config / draft / 削除履歴 / 競合記録"
        + (plan.manualOnlyStores.length ? "\n元JSONに保持（手動確認のみ）: " + plan.manualOnlyStores.join(", ") : "")
        + (plan.skippedStores.length ? "\n未収集ストア: " + plan.skippedStores.join(", ") : "")
        + (plan.hasDraft ? "\nドラフトは元JSONに残します" : "")
        + (plan.referenceWarnings.length ? "\n入力に参照先がないメモ: " + plan.referenceWarnings.length + " 件\n"
          + plan.referenceWarnings.slice(0, 30).map(item => item.id + " — " + item.reasons.join("、")).join("\n") : "")
        + (plan.legacy ? "\n完全削除履歴は未収録。既存IDと端末内の完全削除履歴を照合し、依存先を確認できないメモは保留します。" : "");
      confirm.disabled = false;
    } catch (error) {
      if (isCurrent(version, file)) preview.textContent = "検証失敗: " + String(error.message || error);
    }
  });
  confirm.addEventListener("change", () => {
    confirmed = confirm.checked && selection && isCurrent(selection.version, selection.file) ? selection : null;
    updateRun();
  });
  run.addEventListener("click", async () => {
    if (restoring || !confirmed || confirmed !== selection || !confirm.checked
        || !isCurrent(confirmed.version, confirmed.file)) return;
    const { plan } = confirmed;
    restoring = true;
    confirmed = null;
    confirm.checked = false;
    updateRun();
    confirm.disabled = true;
    fileInput.disabled = true;
    status.textContent = "端末内の既存データと照合し、追加分を保存中です。";
    try {
      const result = await restore.restoreMissingOnly(plan, indexedDB);
      status.textContent = (plan.legacy ? "部分復元を実行" : "復元完了")
        + "：追加 " + result.added + " 件、既存IDを維持 " + result.existing
        + " 件、完全削除済みを除外 " + result.deleted + " 件、保留 " + result.held.length + " 件。"
        + (result.held.length ? "\n" + result.held.slice(0, 30).map(item => item.id + " — " + item.reasons.join("、")).join("\n") : "");
    } catch (error) {
      status.textContent = "復元失敗（既存データは削除しません）: " + String(error.message || error);
    } finally {
      restoring = false;
      fileInput.disabled = false;
      confirm.disabled = false;
      updateRun();
    }
  });
})();
