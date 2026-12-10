import { commitTrial, prepareTrial, resolveTrial } from "./trial-storage.js";

const $ = (id) => document.getElementById(id);
const trial = globalThis.MemoNexusDailyTrial;
let plan;
let busy = false;
const labels = { notes: "メモ（ゴミ箱を含む）", collections: "コレクション", tags: "タグ", attachments: "添付",
  "note-tombstones": "完全削除履歴", "note-conflicts": "競合原稿と受領記録", drafts: "退避原稿" };

function update() {
  const pending = Boolean(trial?.pointer().pending);
  $("prepare").disabled = !trial || busy || pending;
  $("pending").hidden = !pending;
  $("open-app").hidden = !trial || pending || busy;
  for (const id of ["verify", "restore"]) $(id).disabled = busy;
  $("download").disabled = !plan || busy;
  $("approve").disabled = !plan || busy;
  $("apply").disabled = !plan || !$("approve").checked || busy;
}

function action(id, operation) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    update();
    try { await operation(); }
    catch (error) { $("state").textContent = error.message; }
    finally { busy = false; update(); }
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
if (!trial) $("state").textContent = "所有者向けの専用起動CMDから開いてください。";
update();
