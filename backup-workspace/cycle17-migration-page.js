import { openMigrationLab } from "./cycle17-migration.js";
import { fixtureNote, fixtureState } from "./cycle17-migration-fixture.js";

const $ = id => document.getElementById(id);
let lab, label, reference, plan;
let busy = false;

function update() {
  const meta = reference?.meta;
  const phase = meta?.phase;
  const available = {
    connect: true,
    stage: ["ready", "staged", "held"].includes(phase),
    "write-source": Boolean(meta),
    freeze: phase === "staged",
    capture: phase === "frozen",
    approve: phase === "final",
    activate: phase === "approved" || (phase === "final" && $("approve").checked),
    interrupt: phase === "approved" || (phase === "final" && $("approve").checked),
    release: Boolean(meta?.stop),
    "write-active": phase === "active",
    compare: phase === "active",
    export: Boolean(plan),
    rescue: Boolean(plan),
  };
  for (const [id, enabled] of Object.entries(available)) $(id).disabled = busy || !enabled;
  $("receipt").textContent = meta ? [
    `状態 ${phase} | 候補世代 ${meta.generation}`,
    `旧領域 原稿 ${reference.source.state.notes.length} 件 / 添付 ${reference.source.state.attachments.length} 件 / 保存世代 ${reference.source.version}`,
    reference.active ? `新領域 正本 ${reference.active.state.notes.length} 件 / 添付 ${reference.active.state.attachments.length} 件 / 保存世代 ${reference.active.version}` : "新領域 正本未確定",
    meta.ticket && `移行受付番号 ${meta.ticket}`,
    meta.stop && `停止票 ${meta.stop.id} | 期限 ${new Date(meta.stop.expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} JST`,
    meta.binding && `最終原本 SHA-256 ${meta.binding.archiveSha256}`,
    meta.binding && `現在の承認期限 ${new Date(meta.binding.expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} JST`,
    meta.delta && `事前採取との差分 ${meta.delta.status} | 原稿 ${meta.delta.notes.length} 件`,
    meta.receipt && `切替受領票 ${meta.receipt.approvalId}`,
  ].filter(Boolean).join("\n") : "";
}

function action(id, operation) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    update();
    try { $("status").textContent = await operation(); }
    catch (error) { $("status").textContent = error.message; }
    finally {
      try { reference = await lab?.inspect(); }
      catch (error) { reference = undefined; $("status").textContent = "読戻し保留 " + error.message; }
      busy = false;
      update();
    }
  });
}

action("connect", async () => {
  const nextLabel = $("lab-name").value;
  const next = await openMigrationLab(nextLabel);
  lab?.close();
  lab = next;
  label = nextLabel;
  plan = undefined;
  $("approve").checked = false;
  $("difference").textContent = "";
  if (!(await lab.inspect()).source) await lab.seed(fixtureState());
  return "合成試験領域を読み戻しました。";
});
action("stage", async () => { await lab.stage(); return "事前採取の原本と確認票を保存しました。"; });
action("freeze", async () => { await lab.freeze(); return "同じ保存領域で旧側の試験書込みを停止しました。"; });
action("capture", async () => {
  const observer = await openMigrationLab(label);
  try {
    await lab.finalCapture(await observer.observeStop());
    $("approve").checked = false;
    return "停止票を別接続で確認し、最終採取を照合しました。";
  } finally { observer.close(); }
});
$("approve").addEventListener("change", update);
async function activate(fault) {
  const meta = reference.meta;
  const approval = meta.approval || await lab.approve(meta.binding, $("approve").checked);
  $("approve").checked = false;
  await lab.activate(approval, { fault });
  return "新領域の確定受領票を読み戻しました。";
}
action("activate", () => activate());
action("interrupt", () => activate("before-commit"));
action("release", async () => { await lab.releaseStop(); return "停止を解除しました。未確定の承認はHOLDです。"; });

async function edit(bank) {
  const row = reference[bank];
  const state = structuredClone(row.state);
  const note = state.notes.find(({ id }) => id === fixtureNote);
  note.body += `\n${bank === "source" ? "旧" : "新"}側の保存世代 ${row.version + 1}`;
  note.revision += 1;
  note.updatedAt = Date.now();
  await (bank === "source" ? lab.writeSource : lab.writeActive)(row.version, state);
  return "合成原稿の保存と原本保管を確定しました。";
}
action("write-source", () => edit("source"));
action("write-active", () => edit("active"));
action("compare", async () => {
  plan = undefined;
  const result = await lab.compareAfterCutover();
  const old = result.source?.state.notes.find(({ id }) => id === fixtureNote);
  const current = result.active?.state.notes.find(({ id }) => id === fixtureNote);
  $("difference").textContent = [result.status, result.reason,
    ...((result.notes ?? []).map(row => `${row.id}: ${row.fields.join("、")}`)),
    old && `旧領域 revision ${old.revision}\n${old.title}\n${old.body}`,
    current && `新領域 revision ${current.revision}\n${current.title}\n${current.body}`,
  ].filter(Boolean).join("\n\n");
  if (result.status === "CHANGED" && result.notes.some(({ id }) => id === fixtureNote)) plan = await lab.planRescue(fixtureNote, result);
  return "現在の比較結果を読み戻しました。";
});
action("export", async () => {
  const { file } = await lab.exportRescue(plan);
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "srl17-synthetic-rescue.mnbackup";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return "照合済みの合成保管原本を出力しました。";
});
action("rescue", async () => {
  const receipt = await lab.adoptRescue(plan, true);
  plan = undefined;
  return `旧原稿を別ID ${receipt.id} で救済しました。`;
});
update();
