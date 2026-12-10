import { limit, sha } from "./archive.js";
import { compareBanks, exportRescue, inspectBank, inspectCheckpoint, inventory, rescueStores } from "./trial-rescue.js";
import { assessAnchor, prepareAnchor } from "./trial-anchor.js";

const get = (id) => document.getElementById(id);
const labels = {
  notes: "メモ・ゴミ箱", collections: "コレクション", tags: "タグ", attachments: "添付",
  "note-tombstones": "完全削除履歴", "note-conflicts": "競合原稿・拒否記録", drafts: "未保存・退避原稿",
};
let busy = false;
let report;
let snapshot;
let checkpoint;
let anchorPair;
const trial = globalThis.MemoNexusDailyTrial;
function setOptions(id, values) {
  get(id).replaceChildren(...values.map(([label, value]) => new Option(label, value)));
}
function selectedRecord() {
  return snapshot?.state[get("store").value]?.[get("record").selectedIndex];
}
function update() {
  const enabled = !!trial?.enabled;
  const hasCheckpoint = Boolean(get("checkpoint").value);
  const record = selectedRecord();
  const hasRecords = Boolean(record);
  const canInspect = Boolean(get("bank").value);
  const rules = {
    scan: enabled, bank: canInspect, inspect: canInspect, other: !!get("other").value,
    compare: !!snapshot && !!get("other").value && snapshot.source.name !== get("other").value,
    checkpoint: hasCheckpoint, "read-checkpoint": hasCheckpoint, "save-checkpoint": !!checkpoint,
    store: !!snapshot, record: hasRecords, "save-note": typeof record?.id === "string" && !!record.id && get("store").value === "notes",
    "save-bank": !!snapshot, "save-anchor": !!snapshot?.sourceReference && snapshot.completeness === "supported-db-contents",
    "save-anchor-extract": !!anchorPair, "save-anchor-receipt": !!anchorPair, "check-anchor": enabled,
  };
  for (const [id, active] of Object.entries(rules)) get(id).disabled = busy || !active;
}
function action(id, callback) {
  get(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    get("status").textContent = "確認中…";
    update();
    try {
      await callback();
      get("status").textContent = "操作が完了しました。";
    } catch (error) {
      get("status").textContent = error.message;
    } finally {
      busy = false;
      update();
    }
  });
}
function download(blob, name) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}
function jsonBlob(value) {
  return new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
}
function showRecord() {
  const row = selectedRecord();
  if (row) {
    const { blob, ...visible } = row;
    get("record-result").textContent = JSON.stringify(visible, null, 2);
  } else {
    get("record-result").textContent = "確認できる記録はありません。";
  }
  update();
}
function showStore() {
  const rows = snapshot.state[get("store").value];
  setOptions("record", rows.map((row, index) => [
    String(row.title || row.fileName || row.name || row.noteId || row.id || index + 1).slice(0, 200), String(index),
  ]));
  showRecord();
}
async function scan() {
  report = await inventory();
  snapshot = null;
  checkpoint = null;
  anchorPair = null;
  const candidates = report.banks.filter(({ supported }) => supported);
  const options = candidates.map(({ name, classification }) => [classification + " ｜ " + name, name]);
  setOptions("bank", options);
  setOptions("other", options);
  if (options.length > 1) get("other").selectedIndex = 1;
  setOptions("checkpoint", (report.checkpoints ?? []).map((id) => [id, id]));
  setOptions("store", []);
  setOptions("record", []);
  for (const id of ["bank-result", "record-result", "comparison", "checkpoint-result"]) get(id).textContent = "";
  const cachePrefix = "memo-nexus-offline:/__memo_daily_trial__/:";
  const expectedCache = cachePrefix + globalThis.MEMO_OFFLINE_SHELL?.revision;
  get("inventory-result").textContent = [
    ...report.issues, "照合日時 " + report.checkedAt,
    "内部の切替世代 " + (report.internal?.generation ?? "未確認"),
    "ブラウザーの切替世代 " + (report.local?.generation ?? "未確認"),
    ...report.banks.map((bank) => `${bank.classification} ｜ 形式 ${bank.version} ｜ 記録世代 ${bank.generations.join("、") || "未確認"} ｜ ${bank.name}`),
    "隔離世代の件数 " + (report.isolationGenerations ?? "未確認"),
    "退避件数 " + (report.checkpoints?.length ?? "未確認"),
    ...(report.cacheNames ?? []).map((name) => (name === expectedCache ? "現在配布版と同じ識別子のキャッシュ"
      : name.startsWith(cachePrefix) ? "別の試験版キャッシュ・旧版または更新途中" : "用途未確認キャッシュ") + " ｜ " + name),
    ...(report.cacheNames === null ? ["キャッシュの一覧は取得不能。"] : []),
    "オリジン推定容量 " + (report.originUsage == null ? "取得不能" : report.originUsage + " B"),
    "個別DB・キャッシュの実使用量は取得不能。保護中のデータは保持してください。",
  ].join("\n");
}
get("other").addEventListener("change", update);
get("store").addEventListener("change", showStore);
get("record").addEventListener("change", showRecord);
get("checkpoint").addEventListener("change", () => {
  checkpoint = null;
  get("checkpoint-result").textContent = "";
  update();
});
action("scan", scan);
action("inspect", async () => {
  snapshot = null;
  anchorPair = null;
  get("comparison").textContent = "";
  get("bank-result").textContent = "";
  get("record-result").textContent = "";
  snapshot = await inspectBank(get("bank").value);
  const attachmentBytes = snapshot.state.attachments.reduce((total, item) => total + item.size, 0);
  get("bank-result").textContent = [
    snapshot.source.name, "照合日時 " + snapshot.checkedAt,
    snapshot.completeness === "partial" ? "一部救済・未照合箇所あり" : "対応するDB項目の構造を照合済み",
    ...rescueStores.map((name) => labels[name] + " " + snapshot.state[name].length + " 件"),
    "ゴミ箱 " + snapshot.state.notes.filter((note) => note.deletedAt != null).length + " 件",
    "添付原バイト（実測） " + attachmentBytes + " B",
    "フォルダー領域 " + ({
      "recorded-unverified": "接続記録あり・許可と外部内容は未照合",
      unrecorded: "接続記録なし", unknown: "未確認",
    })[snapshot.folderConnection],
    ...snapshot.issues,
  ].join("\n");
  setOptions("store", rescueStores.map((name) => [labels[name], name]));
  showStore();
});
action("compare", async () => {
  const other = await inspectBank(get("other").value);
  const lines = compareBanks(snapshot, other).map(({ store, onlyLeft, onlyRight, changed }) =>
    `${labels[store]} ｜ 左のみ ${onlyLeft} ｜ 右のみ ${onlyRight} ｜ 内容差 ${changed}`);
  get("comparison").textContent = [`左 ${snapshot.source.name}／右 ${other.source.name}`,
    "各読取り時点の差 " + snapshot.checkedAt + " ／ " + other.checkedAt,
    ...lines, ...other.issues].join("\n");
});
action("read-checkpoint", async () => {
  checkpoint = null;
  get("checkpoint-result").textContent = "";
  checkpoint = await inspectCheckpoint(get("checkpoint").value);
  const structure = checkpoint.structure === "unverified" ? "構造未照合" : "収録形式 " + checkpoint.structure;
  get("checkpoint-result").textContent = checkpoint.size + " B ｜ SHA-256 " + checkpoint.sha256 + " ｜ " + structure;
});
action("save-checkpoint", async () => download(new Blob([checkpoint.bytes]), "checkpoint-inspection-only.mnrescue"));
action("save-note", async () => download(await exportRescue(snapshot, selectedRecord().id), "memo-note-rescue.json"));
action("save-bank", async () => download(await exportRescue(snapshot), "memo-db-rescue.json"));
action("save-anchor", async () => {
  anchorPair = null;
  const current = await inventory();
  if (current.finalized?.sha256 !== snapshot.sourceReference.sha256)
    throw new Error("切替記録が変化しました。DBを読み直してください。");
  const extract = await exportRescue(snapshot);
  const anchor = await prepareAnchor(snapshot, extract, get("environment").value, get("dataset").value);
  anchorPair = { extract, receipt: jsonBlob(anchor) };
  get("anchor-result").textContent = "対応する2ファイルを準備しました。それぞれ保存して外部保管先を確認してください。";
});
action("save-anchor-extract", async () => download(anchorPair.extract, "memo-anchor-rescue.json"));
action("save-anchor-receipt", async () => download(anchorPair.receipt, "memo-external-anchor.json"));
action("check-anchor", async () => {
  get("anchor-result").textContent = "";
  const recordFile = get("anchor-input").files[0];
  const extractFile = get("extract-input").files[0];
  if (recordFile?.size > 16384 || extractFile?.size > limit * 3)
    throw new Error("照合できるファイルの上限を超えました。");
  let anchor = null;
  if (recordFile) {
    try { anchor = JSON.parse(await recordFile.text()) ?? {}; }
    catch { anchor = {}; }
  }
  const current = await inventory();
  let contentSha256 = null;
  if (current.finalized && current.finalized.sha256 === anchor?.referenceSha256) {
    const checked = await inspectBank(current.finalized.bank);
    if (checked.sourceReference?.sha256 === current.finalized.sha256) contentSha256 = checked.contentSha256;
  }
  const status = assessAnchor(anchor, current, extractFile ? await sha(extractFile) : null, contentSha256);
  const messages = {
    "external-record-missing": "外部記録を確認できません。初回起動と過去のデータ消失は区別できません。",
    "external-record-invalid": "外部記録の形式が不正です。",
    "extract-digest-mismatch": "外部記録と救済資料のSHA-256が一致しません。",
    "internal-record-unconfirmed": "内部の確定記録を確認できません。",
    "profile-evidence-missing": "外部記録は存在し、このプロファイルのDBは見つかりません。",
    "internal-older-or-diverged": "内部世代が外部記録より小さいか、別の履歴です。",
    "external-older-or-diverged": "外部世代が内部記録より小さいか、別の履歴です。",
    "same-generation-different-reference": "同じ世代番号の確定記録が一致しません。",
    "reference-match-content-differs": "切替記録は一致し、現在のDB内容が受領票採取時と異なります。編集・巻戻り・分岐の確認が必要です。",
    "reference-match-content-unverified": "切替記録は一致し、現在のDB内容は照合できません。",
    "reference-match-extract-unverified": "切替記録と現在のDB内容は一致。対応する救済資料は未照合です。",
    "reference-and-extract-match": "切替記録、現在のDB内容、救済資料のSHA-256が一致しました。",
  };
  get("anchor-result").textContent = messages[status] + " 最新性は未確定です。";
});
if (!trial?.enabled) get("status").textContent = "専用試験版のURLで開いてください。";
update();
