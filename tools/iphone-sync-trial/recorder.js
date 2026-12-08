const syncPath = "/sync-workspace/index.html";
const restorePath = "/backup-workspace/index.html";
const activities = [
  "初回起動と端末公開情報", "鍵を保存してSafari再起動後に使用",
  "受信・プレビュー・確定", "Safari終了後の読戻し", "バックグラウンド移行と復帰",
  "プレビュー後の中断と再開", "77添付を含む完全復元", "旧ZIPから選択救済",
  "容量不足時の停止", "ファイル選択取消しと権限失効", "プライベートブラウズ",
  "ZIP・JSONの書出しと再読込み", "共有先の切断と再接続",
];
const options = [["NOT_TESTED", "未実施"], ["PASS", "期待どおり"], ["FAIL", "相違あり"], ["BLOCKED", "操作不能"]];
const meta = await fetch("/trial-version.json", { cache: "no-store" }).then(response => {
  if (!response.ok) throw new Error("試験版を確認できません");
  return response.json();
});
const key = "memo-nexus-iphone-trial:" + meta.head;
let previous;
try { previous = JSON.parse(localStorage.getItem(key)); } catch { /* Storage can be unavailable. */ }
const log = previous ?? { version: meta, observations: [], checklist: {}, userAgent: navigator.userAgent };
const element = id => document.getElementById(id);
const save = () => {
  try {
    localStorage.setItem(key, JSON.stringify(log));
    return true;
  } catch {
    return false;
  }
};
function record(kind, data) {
  log.observations.push({ time: new Date().toISOString(), path: location.pathname, kind, data });
  if (log.observations.length > 400) {
    log.observations.shift();
    log.omitted = (log.omitted ?? 0) + 1;
  }
  save();
}
function readJson(id) {
  try { return JSON.parse(element(id)?.textContent); } catch { return null; }
}
function showPortal() {
  element("trial-version").textContent = "HEAD " + meta.head + " / tree " + meta.tree;
  element("trial-fixture").textContent = "バックアップ SHA-256 " + meta.fixtureSha256;
  for (const [index, name] of activities.entries()) {
    const row = document.createElement("p");
    const label = document.createElement("label");
    const select = document.createElement("select");
    label.append((index + 1) + ". " + name + " ", select);
    for (const [value, title] of options) select.add(new Option(title, value));
    select.value = log.checklist[index + 1] ?? "NOT_TESTED";
    select.addEventListener("change", () => {
      log.checklist[index + 1] = select.value;
      record("manual-observation", { item: index + 1, status: select.value });
      element("trial-storage").textContent = save() ? "端末に記録しました。" : "このタブを閉じる前にJSONを保存してください。";
    });
    row.append(label);
    element("trial-checklist").append(row);
  }
  element("trial-export").disabled = false;
  element("trial-export").addEventListener("click", exportLog);
  element("trial-storage").textContent = save() ? "この端末の試験記録を保持しています。" : "このタブを閉じる前にJSONを保存してください。";
}
function exportLog() {
    const result = { ...log, checklist: activities.map((name, index) => ({
      item: index + 1, name, status: log.checklist[index + 1] ?? "NOT_TESTED",
    })) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "memo-iphone-trial-" + meta.head.slice(0, 8) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function productObservations() {
  const targets = ["status", "active", "preview-value", "preview", "assets"].map(element).filter(Boolean);
  let last;
  const observer = new MutationObserver(() => {
    const current = readJson("active");
    const preview = readJson("preview-value");
    const state = {
      status: element("status")?.textContent?.trim().slice(0, 250),
      currentGeneration: current?.["現在世代"],
      counts: current?.["収録件数"] ?? preview?.counts,
      wireSha256: preview?.wire,
      restoreSummary: element("preview")?.textContent?.trim().slice(0, 400),
      candidateGeneration: preview?.id,
      verifiedAttachmentCount: current?.["収録件数"]?.attachments,
      selectableAttachments: element("assets")?.querySelectorAll("option[value]:not([value=''])").length,
      receiveEnabled: element("receive") ? !element("receive").disabled : undefined,
    };
    const serialized = JSON.stringify(state);
    if (serialized !== last) record("product-state", state);
    last = serialized;
  });
  for (const target of targets) observer.observe(target, { childList: true, characterData: true, subtree: true });
  if (element("receive")) observer.observe(element("receive"), { attributes: true, attributeFilter: ["disabled"] });
  for (const input of document.querySelectorAll("input[type=file]")) {
    input.addEventListener("change", () => record("file-selection", { control: input.id, selected: input.files.length > 0 }));
    input.addEventListener("cancel", () => record("file-cancelled", { control: input.id }));
  }
  const back = document.createElement("p");
  const link = document.createElement("a");
  link.href = "/";
  link.textContent = "確認票に戻る";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "この画面の結果JSONを保存";
  button.addEventListener("click", exportLog);
  back.append(link, " ", button);
  document.querySelector("main").prepend(back);
}
record("page-entry", { secure: isSecureContext, online: navigator.onLine });
document.addEventListener("visibilitychange", () => record("visibility", { state: document.visibilityState }));
for (const event of ["online", "offline", "pagehide", "pageshow"]) {
  addEventListener(event, () => record(event, { online: navigator.onLine }));
}
addEventListener("storage", event => {
  if (event.key !== key || !event.newValue) return;
  const updated = JSON.parse(event.newValue);
  log.checklist = updated.checklist;
  log.observations = updated.observations;
  log.omitted = updated.omitted;
});
if ([syncPath, restorePath].includes(location.pathname)) productObservations();
else showPortal();
