"use strict";
(() => {
  const fileInput = document.getElementById("emergencyFile");
  const preview = document.getElementById("restorePreview");
  const confirm = document.getElementById("restoreConfirm");
  const run = document.getElementById("restoreRun");
  const status = document.getElementById("restoreStatus");
  const restore = globalThis.MemoNexusEmergencyRestore;
  let plan = null;
  fileInput.addEventListener("change", async () => {
    plan = null;
    run.disabled = true;
    confirm.checked = false;
    confirm.disabled = true;
    status.textContent = "";
    const file = fileInput.files?.[0];
    if (!file) { preview.textContent = "ファイル未選択"; return; }
    try {
      if (file.size > restore.MAX_JSON_BYTES) throw new Error("JSONファイルが256MiBの安全上限を超えています");
      plan = restore.parseBackup(await file.text());
      const counts = Object.entries(plan.groups).map(([name, records]) => name + ": " + records.length).join("\n");
      preview.textContent = "形式検証OK。候補合計 " + plan.total + " 件\n" + counts
        + "\n元の完全性: " + plan.sourceCompleteness
        + "\n自動復元の対象外: local-config / draft / 削除履歴 / 競合記録"
        + (plan.manualOnlyStores.length ? "\n元JSONに保持（手動確認のみ）: " + plan.manualOnlyStores.join(", ") : "")
        + (plan.skippedStores.length ? "\n未収集ストア: " + plan.skippedStores.join(", ") : "")
        + (plan.hasDraft ? "\nドラフトは元JSONに残します" : "");
      confirm.disabled = false;
    } catch (error) {
      preview.textContent = "検証失敗: " + String(error.message || error);
    }
  });
  confirm.addEventListener("change", () => { run.disabled = !confirm.checked || !plan; });
  run.addEventListener("click", async () => {
    if (!plan || !confirm.checked) return;
    run.disabled = true;
    confirm.disabled = true;
    fileInput.disabled = true;
    status.textContent = "端末内の既存データと照合し、追加分を保存中です。";
    try {
      const result = await restore.restoreMissingOnly(plan, indexedDB);
      status.textContent = "復元完了：追加 " + result.added + " 件、既存IDを維持 " + result.existing
        + " 件。既存データの変更・削除は行っていません。ブラウザを再読み込みする前に件数を確認してください。";
    } catch (error) {
      status.textContent = "復元失敗（既存データは削除しません）: " + String(error.message || error);
    } finally {
      fileInput.disabled = false;
      confirm.disabled = false;
    }
  });
})();
