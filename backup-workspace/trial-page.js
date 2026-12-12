import { commitTrial, prepareTrial, resolveTrial, prepareTransferredEditor,
  commitTransferredEditor } from "./trial-storage.js";

const $ = (id) => document.getElementById(id);
const trial = globalThis.MemoNexusDailyTrial;
let plan;
let busy = false;
let reference;
const labels = { notes: "メモ（ゴミ箱を含む）", collections: "コレクション", tags: "タグ", attachments: "添付",
  "note-tombstones": "完全削除履歴", "note-conflicts": "競合原稿と受領記録", drafts: "退避原稿" };

function update() {
  const pending = Boolean(reference?.pointer.pending);
  const transfer = reference?.transfer;
  const transferPrepared = transfer?.phase === "prepared";
  $("prepare").disabled = !reference || busy || pending || Boolean(transfer);
  $("pending").hidden = !pending;
  $("open-app").hidden = !reference || pending || busy || Boolean(reference.pointer.pendingTransfer);
  for (const id of ["verify", "restore"]) $(id).disabled = busy;
  $("download").disabled = !plan || busy;
  $("approve").disabled = !plan || busy;
  $("apply").disabled = !reference || !plan || !$("approve").checked || busy;
  $("protected-transfer").hidden = !trial?.protectedOrigin;
  $("transfer-prepare").disabled = busy || !["isolated", "staging", "prepared"].includes(transfer?.phase);
  for (const id of ["transfer-recheck", "transfer-recheck-digest", "transfer-approve"])
    $(id).disabled = busy || !transferPrepared;
  $("transfer-apply").disabled = busy || !transferPrepared || !$("transfer-approve").checked ||
    !$("transfer-recheck").files[0] || !/^[0-9a-f]{64}$/.test($("transfer-recheck-digest").value.trim());
  if (trial?.protectedOrigin) {
    $("transfer-summary").textContent = transfer ? [
      {
        requested: "移行元確認・受付済み",
        isolated: "原本退避と隔離世代の確定",
        staging: "候補作成の中断を確認・再照合待ち",
        prepared: "全件照合済み・移行元再確認と切替承認待ち",
        held: "移行元の変化を検出・切替保留",
        active: "切替確定・通常編集を開始できます"
      }[transfer.phase],
      "受付番号 " + transfer.ticket,
      transfer.recheckTicket && "移行元再取得番号 " + transfer.recheckTicket,
      transfer.sourceGeneration && "移行元取得世代 " + transfer.sourceGeneration,
      transfer.archiveSha256 && "移行元原本SHA-256 " + transfer.archiveSha256,
      transfer.isolationGeneration && "隔離世代 " + transfer.isolationGeneration,
      transfer.bankDigest && "通常編集候補の照合SHA-256 " + transfer.bankDigest,
      transfer.generation && "確定切替世代 " + transfer.generation,
    ].filter(Boolean).join("\n") : "未移行";
  }
}

async function refresh() {
  try { reference = await trial?.requireReference(); }
  catch (error) {
    reference = undefined;
    const status = $("state");
    status.textContent = status.textContent.includes("SAVE_UNKNOWN")
      ? status.textContent + "\n" + error.message : error.message;
  }
  update();
}

function action(id, operation) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    update();
    try { await operation(); }
    catch (error) { $("state").textContent = error.message; }
    finally { await refresh(); busy = false; update(); }
  });
}

action("prepare", async () => {
  plan = null;
  $("difference").textContent = "";
  $("approve").checked = false;
  plan = await prepareTrial();
  $("difference").textContent = ["隔離世代 " + plan.generation,
    ...Object.entries(plan.counts).map(([name, [before, after]]) => `${labels[name]} ${before} → ${after}`),
    "追加されるメモの例 " + (plan.addedNotes.join("、") || "なし"),
    "復旧資料のテーマ " + (plan.theme ?? "既定"), "退避 SHA-256 " + plan.checkpointSha256].join("\n");
  $("state").textContent = "試験DBを退避し、反映予定データの読戻しが一致しました。";
});
$("approve").addEventListener("change", update);
action("apply", async () => {
  const approved = $("approve").checked;
  const selected = plan;
  plan = null;
  $("approve").checked = false;
  await commitTrial(selected, approved);
  $("state").textContent = "試験DBへの反映と読戻しが完了しました。";
});
action("download", () => {
  const link = document.createElement("a");
  const url = URL.createObjectURL(plan.checkpoint);
  link.href = url;
  link.download = plan.id + ".mnbackup";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});
action("verify", async () => {
  await resolveTrial(false);
  $("state").textContent = "試験DBを読み戻して確定しました。";
});
action("restore", async () => {
  await resolveTrial(true);
  $("state").textContent = "退避と一致した旧試験DBへ戻しました。";
});
action("transfer-prepare", async () => {
  $("transfer-approve").checked = false;
  await prepareTransferredEditor();
  $("state").textContent = "通常編集候補の全件を読み戻しました。ここで表示した再取得番号を移行元に入力してください。";
});
for (const id of ["transfer-recheck", "transfer-recheck-digest"]) {
  $(id).addEventListener("input", () => {
    $("transfer-approve").checked = false;
    update();
  });
}
$("transfer-approve").addEventListener("change", update);
action("transfer-apply", async () => {
  const consent = $("transfer-approve").checked;
  $("transfer-approve").checked = false;
  await commitTransferredEditor(reference.transfer, $("transfer-recheck").files[0],
    $("transfer-recheck-digest").value.trim(), consent);
  $("state").textContent = "通常編集への切替が確定しました。旧領域と退避原本を保持しています。";
});
if (!trial) $("state").textContent = "所有者向けの専用起動CMDから開いてください。";
if (trial?.inventory) {
  $("inventory").hidden = false;
  $("inventory-read").addEventListener("click", async () => {
    const status = $("inventory-status");
    try {
      const report = await trial.inventory();
      status.textContent = [
        report.error, `切替世代 ${report.generation ?? "未確定"}`,
        ...report.banks.map(({ name, version, state }) => `${state} | DB形式 ${version} | ${name}`),
        `反映前退避 ${report.checkpoints ?? "未確認"} 件`,
        `キャッシュ保存版（完全性は未照合） ${report.releases.map((revision) => revision.slice(0, 12)).join("、") || "なし"}`,
        `保存領域の合計推定使用量 ${report.estimate?.usage ?? "未確認"} バイト`,
        "未照合の領域は保持してください。",
      ].filter(Boolean).join("\n");
    } catch (error) {
      status.textContent = "保存状況を取得できません。 " + error.message;
    }
  });
}
update();
void refresh();
