import { openMigrationLab } from "./cycle17-migration.js";
import { fixtureNote, fixtureState } from "./cycle17-migration-fixture.js";

const $ = id => document.getElementById(id);
let lab, label, reference, plan, comparison, pollTimer, monitorView;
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
    "monitor-poll": phase === "active",
    "monitor-toggle": phase === "active",
    "monitor-version": Boolean(reference?.monitor),
    "monitor-export": Boolean(reference?.monitor),
    "rescue-note": Boolean(comparison?.notes?.length),
    export: Boolean(plan),
    rescue: Boolean(plan?.canAdopt),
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

function action(id, operation, event = "click") {
  $(id).addEventListener(event, async () => {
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
  stopMonitoring();
  lab?.close();
  lab = next;
  label = nextLabel;
  plan = undefined;
  comparison = undefined;
  $("rescue-note").replaceChildren();
  $("approve").checked = false;
  $("difference").textContent = "";
  const original = await lab.inspect();
  if (!original.source) await lab.seed(fixtureState());
  renderMonitor(original.monitor && { ...original.monitor, status: "再照合待ち" });
  renderRescueReceipt(await lab.readLastRescueReceipt());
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

function renderMonitor(value) {
  monitorView = value;
  $("monitor-status").textContent = [
    pollTimer && "この画面で5秒ごとに照合中",
    value ? value.status : "監視票なし",
    value?.reason,
    value?.through && `旧領域 照合済み世代 ${value.through.version} / 観測時の最新世代 ${value.sourceHead}`,
    value?.checkedAt && `観測時刻 ${new Date(value.checkedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} JST`,
    value?.status === "MATCH" && value.steps.some(step => step.status === "CHANGED") && "現在は一致しています。観測間に変更があります。",
    ...(value?.steps ?? []).map(step => `世代 ${step.version} ・ 原稿差分 ${step.notes.length} 件 / ${step.status}`),
  ].filter(Boolean).join("\n");
  if (value?.through) {
    $("monitor-version").max = value.through.version;
    if (!$("monitor-version").value) $("monitor-version").value = value.through.version;
  }
}
let polling = false;
async function refreshMonitor() {
  if (polling) return;
  polling = true;
  const session = lab;
  try {
    const value = await session.pollMonitor();
    const fresh = await session.inspect();
    if (session === lab) {
      renderMonitor(value);
      reference = fresh;
      update();
    }
  } finally { polling = false; }
}
function stopMonitoring() {
  clearInterval(pollTimer);
  pollTimer = undefined;
  $("monitor-toggle").textContent = "この画面で継続監視を開始";
}
action("monitor-poll", async () => {
  await refreshMonitor();
  return "旧領域の監視票を確認しました。";
});
action("monitor-toggle", async () => {
  if (pollTimer) {
    stopMonitoring();
    renderMonitor(monitorView);
    return "この画面の継続監視を停止しました。監視票は保持されます。";
  }
  pollTimer = setInterval(() => {
    if (!busy) refreshMonitor().catch(error => renderMonitor({ status: "UNKNOWN", reason: error.message }));
  }, 5000);
  $("monitor-toggle").textContent = "この画面の継続監視を停止";
  await refreshMonitor();
  return "この画面の継続監視を開始しました。";
});

async function showSelectedComparison() {
  plan = undefined;
  const result = comparison;
  const selectedId = $("rescue-note").value;
  const old = result.source?.state.notes.find(({ id }) => id === selectedId);
  const current = result.active?.state.notes.find(({ id }) => id === selectedId);
  $("difference").textContent = [result.status, result.reason,
    result.datasets?.length && `原稿以外の差分 ${result.datasets.join("、")}`,
    ...((result.notes ?? []).map(row => `${row.id}: ${row.fields.join("、")}`)),
    old && `旧領域 revision ${old.revision}\n${old.title}\n${old.body}`,
    current && `新領域 revision ${current.revision}\n${current.title}\n${current.body}`,
  ].filter(Boolean).join("\n\n");
  if (result.status === "CHANGED" && selectedId) {
    plan = await lab.planRescue(selectedId, result);
    $("difference").textContent += "\n\n救済操作 " + plan.operationId;
  }
  return "現在の比較結果を読み戻しました。";
}
action("compare", async () => {
  comparison = await lab.compareAfterCutover();
  $("rescue-note").replaceChildren(...(comparison.notes ?? []).map(row => {
    const option = document.createElement("option");
    option.value = row.id;
    option.textContent = row.id;
    return option;
  }));
  return showSelectedComparison();
});
action("rescue-note", showSelectedComparison, "change");

function download(file, name) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
action("export", async () => {
  const { file } = await lab.exportRescue(plan);
  download(file, "srl18-synthetic-rescue.mnbackup");
  return "照合済みの合成保管原本を出力しました。";
});
action("monitor-export", async () => {
  const version = $("monitor-version").valueAsNumber;
  const { file } = await lab.exportMonitorRevision(version);
  download(file, `srl18-synthetic-source-${version}.mnbackup`);
  return "確認済みの旧領域世代を別ファイルに救済しました。";
});
function renderRescueReceipt(receipt) {
  $("rescue-receipt").textContent = receipt ? `最新の救済受領票 ${receipt.operationId} ・ 別ID ${receipt.id}` : "";
}
action("rescue", async () => {
  let receipt;
  try { receipt = await lab.adoptRescue(plan, true); }
  catch (error) {
    if (!error.message.startsWith("SAVE_UNKNOWN")) throw error;
    receipt = await lab.readRescueReceipt(plan.operationId);
    if (!receipt) throw error;
  }
  renderRescueReceipt(receipt);
  plan = undefined;
  return `旧原稿を別ID ${receipt.id} で救済しました。`;
});
update();
