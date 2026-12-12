import { emptyState, decode, coverageOf, sha } from "./archive.js";
import { bindRecoveryCheck } from "./recovery-check.js";
import {
  readSource,
  isTransfer,
  requireFreshProfile,
  previewTransfer,
  requestEditorTransfer,
  openWorkspace,
  currentWorkspace,
  inspectAndConfirm,
  previewRescue,
  previewVerifiedRecovery,
  checkpoint,
  commit,
  exportActive,
  readCheckpoint,
  checkpointIds,
} from "./storage.js";
const $ = (id) => document.getElementById(id);
if (globalThis.MemoNexusDailyTrial?.enabled) $("daily-trial-link").hidden = false;
let db,
  plan,
  view,
  rows = [],
  busy = false;
let rescueSource = null;
let targetRequest = null;
let completePlan = false;
let rescuePackage = null;
let rescueExport = null;
let rescueRevision = 0;
let lockRescueSelection = false;
const recovery = bindRecoveryCheck($("recovery-check"), () => {
  if (completePlan) invalidatePlan();
  buttons();
}, buttons);
async function workspace() {
  return db || (db = await openWorkspace());
}
async function census() {
  if (!navigator.serviceWorker) return false;
  let timer, port;
  try {
    const response = (async () => {
      await navigator.serviceWorker.register("./census-worker.js", {
        scope: "./",
      });
      const registration = await navigator.serviceWorker.ready;
      if (
        registration.scope !== new URL("./", location.href).href ||
        !registration.active ||
        registration.active.scriptURL !==
          new URL("census-worker.js", location.href).href
      )
        return false;
      return new Promise((ok) => {
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = (e) => ok(e.data === 0);
        registration.active.postMessage("count-clients", [channel.port2]);
      });
    })();
    return await Promise.race([
      response,
      new Promise((ok) => {
        timer = setTimeout(() => ok(false), 2000);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    port?.close();
  }
}
function save(blob, name) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function fill(select, choices) {
  select.replaceChildren(...choices.map((v, i) => new Option(v, String(i))));
}
function buttons() {
  $("checkpoint").disabled = !plan || busy;
  $("confirm").disabled = !plan?.checkpoint || busy;
  $("prepare-recovery").disabled = busy || !recovery.matches();
  for (const field of $("recovery-check").querySelectorAll("input")) field.disabled = busy;
  $("export").disabled = !view?.id || busy;
  const row = rows[Number($("notes").value)];
  $("view").disabled = !row || busy;
  $("rescue").disabled = !row?.draft || busy;
  $("asset").disabled = !view?.state.attachments.length || busy;
  $("download-checkpoint").disabled = !$("history").options.length || busy;
  $("rescue-source").disabled = !rescueSource || busy;
  $("notes").disabled = lockRescueSelection;
  $("prepare-rescue").disabled = !$("rescue-source").value || busy;
  $("export-rescue").disabled = !rescueExport || busy;
  for (const id of ["rescue-file", "capture", "inspect", "quiet",
    "start-transfer", "source-request", "transfer-freeze", "issue-transfer", "transfer-file",
    "transfer-digest", "preview-transfer"])
    $(id).disabled = busy;
}
function action(id, event, fn) {
  $(id).addEventListener(event, async () => {
    if (busy) return;
    busy = true;
    lockRescueSelection = id === "checkpoint" || id === "confirm";
    buttons();
    try {
      await fn();
    } catch (error) {
      $("status").textContent = "停止しました。" + error.message;
    } finally {
      busy = false;
      lockRescueSelection = false;
      buttons();
    }
  });
}
const label = (kind) => (kind === "complete" ? "完全" : "部分");
function displayPlan(p) {
  plan = p;
  const s = p.state,
    old = p.base.state;
  $("preview").textContent = [
    (isTransfer(p.incoming.manifest) ? "移行用ファイル　世代 " : label(p.incoming.kind) + "バックアップ　世代 ") +
      p.incoming.manifest.generation,
    "復元先の退避前 → 承認後の予定",
    ...Object.entries({
      メモ: "notes",
      コレクション: "collections",
      タグ: "tags",
      添付: "attachments",
      完全削除履歴: "note-tombstones",
      競合原稿と受領記録: "note-conflicts",
      退避原稿: "drafts",
    }).map(([k, v]) => k + " " + old[v].length + " → " + s[v].length),
    "テーマ " + (old.theme || "既定") + " → " + (s.theme || "既定"),
    "取得状態 " + JSON.stringify(p.incoming.manifest.coverage),
  ].join("\n");
  $("status").textContent =
    "検証済み。内容を確認し、復元先を退避してください。";
}
async function inspect() {
  view = await inspectAndConfirm(await workspace());
  rows = [
    ...view.state.notes.map((note) => ({ note })),
    ...view.state.drafts.map((note) => ({ note, draft: true })),
    ...view.state["note-conflicts"]
      .filter((x) => x.kind === "memo-conflict-draft")
      .map((x) => ({ note: x.snapshot, draft: true })),
  ];
  fill(
    $("notes"),
    rows.map((r) => (r.draft ? "原稿　" : "") + r.note.title),
  );
  fill(
    $("assets"),
    view.state.attachments.map((r) => r.fileName),
  );
  const ids = await checkpointIds(db);
  $("history").replaceChildren(...ids.map((id) => new Option(id, id)));
  $("body").textContent = "";
  $("status").textContent = view.id
    ? "照合済みの隔離世代 " + view.id
    : "隔離領域は空です";
}
action("capture", "click", async () => {
  const p = await readSource($("quiet").checked, census);
  save(p.file, "memo-" + p.kind + "-" + p.manifest.generation + ".mnbackup");
  $("status").textContent =
    label(p.kind) +
    "バックアップを検証しました。取得状態 " +
    JSON.stringify(p.manifest.coverage);
});
function invalidatePlan() {
  rescueRevision++;
  plan = null;
  completePlan = false;
  rescuePackage = null;
  $("preview").textContent = "入力が変更されました。復元計画を作り直してください。";
  buttons();
}
$("transfer-file").addEventListener("change", invalidatePlan);
$("transfer-digest").addEventListener("input", invalidatePlan);
$("source-request").addEventListener("input", () => { $("source-digest").textContent = ""; });
action("start-transfer", "click", async () => {
  invalidatePlan();
  targetRequest = null;
  $("target-request").textContent = "";
  await requireFreshProfile();
  if ((await currentWorkspace(await workspace())).id !== null)
    throw new Error("移行先の隔離領域は既に使用されています");
  targetRequest = globalThis.MemoNexusDailyTrial?.protectedOrigin
    ? await requestEditorTransfer(await workspace())
    : crypto.randomUUID();
  $("target-request").textContent = targetRequest;
  $("status").textContent = "この番号を移行元の画面に入力してください。";
});
action("issue-transfer", "click", async () => {
  $("source-digest").textContent = "";
  if (!$("transfer-freeze").checked)
    throw new Error("全端末の停止と読戻しまでの静止を確認してください");
  const p = await readSource($("quiet").checked, census, $("source-request").value.trim());
  const digest = await sha(p.file);
  save(p.file, "memo-transfer-" + crypto.randomUUID() + ".mnbackup");
  $("source-digest").textContent = digest;
  $("status").textContent = "移行ファイルを取得しました。移行先でこのSHA-256を入力してください。";
});
action("preview-transfer", "click", async () => {
  invalidatePlan();
  clearRescueSource();
  $("rescue-file").value = "";
  const p = await previewTransfer(await workspace(), $("transfer-file").files[0],
    targetRequest, $("transfer-digest").value.trim());
  displayPlan(p);
});
action("prepare-recovery", "click", async () => {
  invalidatePlan();
  clearRescueSource();
  $("rescue-file").value = "";
  if (!recovery.matches()) throw new Error("バックアップと確定記録を照合してください");
  const p = await previewVerifiedRecovery(await workspace(), recovery.inputs());
  completePlan = true;
  displayPlan(p);
});
action("checkpoint", "click", async () => {
  const p = plan;
  const selected = rescuePackage?.plan === p ? rescuePackage.isCurrent : undefined;
  const f = await checkpoint(db, p, selected);
  save(f, "memo-before-" + p.checkpoint + ".mnbackup");
  $("status").textContent = "退避と隔離世代の読戻しが完了しました。内容を確認して承認してください。";
});
action("confirm", "click", async () => {
  const p = plan;
  const rescue = rescuePackage?.plan === p ? rescuePackage : null;
  const inputs = completePlan ? recovery.inputs() : undefined;
  plan = null;
  completePlan = false;
  if (isTransfer(p.incoming.manifest)) {
    await requireFreshProfile();
    targetRequest = null;
    $("target-request").textContent = "";
  }
  const receipt = await commit(db, p, true, inputs, rescue?.isCurrent);
  await inspect();
  if (rescuePackage === rescue && rescue) rescueExport = rescue.file;
  rescuePackage = null;
  $("status").textContent = "復元完了・読戻し一致　" + receipt.id +
    (isTransfer(p.incoming.manifest) && globalThis.MemoNexusDailyTrial?.protectedOrigin
      ? "。保護試験DBへの反映画面から通常編集候補の照合へ進んでください。" : "");
});
action("inspect", "click", async () => {
  if (rescuePackage) invalidatePlan();
  rescueExport = null;
  await inspect();
});
action("export", "click", async () =>
  save(
    await exportActive(db),
    "memo-" + label(coverageOf(view.coverage)) + "-" + view.id + ".mnbackup",
  ),
);
action("view", "click", () => {
  $("body").textContent = rows[Number($("notes").value)].note.body;
});
$("notes").addEventListener("change", () => {
  rescueRevision++;
  rescueExport = null;
  if (plan && plan === rescuePackage?.plan) invalidatePlan();
  buttons();
});
action("asset", "click", () => {
  const r = view.state.attachments[Number($("assets").value)];
  save(r.blob, r.fileName);
});
action("download-checkpoint", "click", async () =>
  save(
    await readCheckpoint(db, $("history").value),
    "memo-before-" + $("history").value + ".mnbackup",
  ),
);
action("rescue", "click", async () => {
  invalidatePlan();
  rescueExport = null;
  const row = rows[Number($("notes").value)];
  if (!row?.draft) return;
  await planRescue("notes", row, view.state, {
    format: "isolated-draft",
    generation: view.id,
  });
});

function clearRescueSource() {
  rescueSource = null;
  rescueExport = null;
  $("rescue-source").replaceChildren();
  $("rescue-text").textContent = "";
}

function eligibleRescueRows(state, rows) {
  const tombstones = new Set(state["note-tombstones"].map((row) => row.noteId));
  return rows.filter(({ note }) => note.deletedAt == null && !tombstones.has(note.id));
}

action("rescue-file", "change", async () => {
  clearRescueSource();
  invalidatePlan();
  $("preview").textContent = "原稿を選んでください。";
  const file = $("rescue-file").files[0];
  if (!file) return;
  let state, choices, sourceGeneration;
  if (/\.zip$/i.test(file.name)) {
    const zip = globalThis.MemoNexusMarkdownBundleUtils;
    const api = globalThis.MemoNexusBackupBundleUtils;
    if (file.size > zip.MAX_IMPORT_ZIP_BYTES) throw new Error("ZIPが上限を超えています");
    const entries = zip.parseStoredZipEntries(new Uint8Array(await file.arrayBuffer()));
    await api.verifyPortableFiles(entries);
    const parsed = api.parsePortableBackup(entries, {
      parseNote:globalThis.MemoNexusLocalMarkdown.parseLocalNote,
      normalizeTagDefinitions:globalThis.MemoNexusTags.normalizeTagDefinitions,
      verifyInventory:true, idFactory:() => crypto.randomUUID()
    });
    if (!parsed) throw new Error("移植ZIPの目録がありません");
    state = emptyState();
    state.tags = parsed.tags;
    state.collections = parsed.collections;
    choices = parsed.notes.map(({note, attachments, missingAttachmentPaths}) => {
      for (const {data, ...asset} of attachments) {
        const blob = new Blob([data], {type:asset.mimeType});
        state.attachments.push({...asset, memoId:note.id, blob, size:blob.size});
      }
      return {note, missing:missingAttachmentPaths?.length > 0};
    });
    state.notes = choices.map(({ note }) => note);
  } else {
    const decoded = await decode(file);
    state = decoded.state;
    sourceGeneration = decoded.manifest.generation;
    choices = [
      ...state.notes.map(note => ({note})),
      ...state.drafts.map(note => ({note, draft:true})),
      ...state["note-conflicts"].filter(row => row.kind === "memo-conflict-draft").map(row => ({note:row.snapshot, draft:true}))
    ];
  }
  const origin = {
    format: /\.zip$/i.test(file.name) ? "portable-zip" : "mnbackup-v1",
    generation: sourceGeneration ?? null,
    sha256: await sha(file),
    deletionStatus: "unknown",
  };
  choices = eligibleRescueRows(state, choices);
  rescueSource = {state, choices, origin};
  $("rescue-source").replaceChildren(new Option("原稿を選択", ""), ...choices.map((row, i) =>
    new Option((row.draft ? "原稿　" : "") + row.note.title, String(i))));
  $("status").textContent = "救済候補 " + choices.length + " 件。選択して本文を確認してください。";
});

$("rescue-source").addEventListener("change", () => {
  invalidatePlan();
  rescueExport = null;
  const value = $("rescue-source").value;
  const row = value ? rescueSource?.choices[Number(value)] : null;
  if (row) {
    const { state, origin } = rescueSource;
    const owned = state.attachments.filter(({ memoId }) => memoId === row.note.id);
    const refs = globalThis.MemoNexusAttachmentUtils.extractAttachmentReferenceIds(row.note.body);
    const missing = row.missing || Array.from(refs).some((id) => !owned.some((file) => file.id === id));
    $("rescue-text").textContent = [
      row.note.body,
      "",
      "出典形式 " + origin.format,
      "出典世代 " + (origin.generation ?? "不明"),
      "出典SHA-256 " + origin.sha256,
      "最終的な削除状態は不明です。選んだ原稿は別IDの隔離候補です。",
      missing ? "回収できない添付があります。" : "この資料で確認できた添付 " + owned.length + " 件",
      ...owned.map(({ fileName, size }) => fileName + "（" + size + " bytes）"),
    ].join("\n");
  } else {
    $("rescue-text").textContent = "";
  }
  $("preview").textContent = "選んだ原稿の救済内容を確認してください。";
  buttons();
});

action("prepare-rescue", "click", async () => {
  invalidatePlan();
  rescueExport = null;
  const value = $("rescue-source").value;
  if (!value || !rescueSource) return;
  const row = rescueSource.choices[Number(value)];
  if (row.missing) throw new Error("選んだ原稿の添付を確認できません。元のファイルを保持してください。");
  await planRescue("rescue-source", row, rescueSource.state, rescueSource.origin);
});
action("export-rescue", "click", () => {
  if (rescueExport) save(rescueExport, "memo-isolated-rescue.mnbackup");
});

async function planRescue(select, row, sourceState, origin) {
  const revision = rescueRevision;
  const selected = $(select).value;
  const isCurrent = () => rescueRevision === revision && $(select).value === selected;
  const result = await previewRescue(await workspace(), { row, sourceState, origin });
  if (!isCurrent()) {
    $("status").textContent = "選択が変更されました。現在の原稿で救済計画を作成してください。";
    return;
  }
  rescuePackage = { ...result, isCurrent };
  displayPlan(result.plan);
  $("preview").textContent += "\n選んだ原稿　" + row.note.title;
}
