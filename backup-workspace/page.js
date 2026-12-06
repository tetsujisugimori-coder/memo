import { emptyState, encode, decode, coverageOf } from "./archive.js";
import {
  readSource,
  openWorkspace,
  inspectAndConfirm,
  preview,
  checkpoint,
  commit,
  exportActive,
  readCheckpoint,
  checkpointIds,
} from "./storage.js";
const $ = (id) => document.getElementById(id);
let db,
  plan,
  view,
  rows = [],
  busy = false;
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
  $("export").disabled = !view?.id || busy;
  const row = rows[Number($("notes").value)];
  $("view").disabled = !row || busy;
  $("rescue").disabled = !row?.draft || busy;
  $("asset").disabled = !view?.state.attachments.length || busy;
  $("download-checkpoint").disabled = !$("history").options.length || busy;
  for (const id of ["file", "capture", "inspect", "quiet"])
    $(id).disabled = busy;
}
function action(id, event, fn) {
  $(id).addEventListener(event, async () => {
    if (busy) return;
    busy = true;
    buttons();
    try {
      await fn();
    } catch (error) {
      $("status").textContent = "停止しました。" + error.message;
    } finally {
      busy = false;
      buttons();
    }
  });
}
const label = (kind) => (kind === "complete" ? "完全" : "部分");
async function showPlan(file) {
  plan = null;
  $("preview").textContent = "検証中";
  const checked = await decode(file);
  const p = await preview(await workspace(), file, checked);
  plan = p;
  const s = p.state,
    old = p.base.state;
  $("preview").textContent = [
    label(p.incoming.kind) +
      "バックアップ　世代 " +
      p.incoming.manifest.generation,
    "復元先の退避前 → 確定予定",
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
action("file", "change", async () => {
  const file = $("file").files[0];
  if (file) await showPlan(file);
});
action("checkpoint", "click", async () => {
  const f = await checkpoint(db, plan);
  save(f, "memo-before-" + plan.checkpoint + ".mnbackup");
  $("status").textContent = "退避物の読戻しとSHA-256照合が完了しました。";
});
action("confirm", "click", async () => {
  const p = plan;
  plan = null;
  const receipt = await commit(db, p, true);
  await inspect();
  $("status").textContent = "復元完了・読戻し一致　" + receipt.id;
});
action("inspect", "click", inspect);
action("export", "click", async () =>
  save(
    await exportActive(db),
    "memo-" + label(coverageOf(view.coverage)) + "-" + view.id + ".mnbackup",
  ),
);
action("view", "click", () => {
  $("body").textContent = rows[Number($("notes").value)].note.body;
});
$("notes").addEventListener("change", buttons);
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
  const row = rows[Number($("notes").value)];
  if (!row?.draft) return;
  const now = Date.now(),
    state = emptyState(),
    id = crypto.randomUUID(),
    note = row.note;
  const collection = view.state.collections.find(
    (r) => r.id === note.collectionId,
  ) || { id: "system-unclassified", name: "未分類", parentId: null };
  state.collections = [...view.state.collections];
  if (!state.collections.some((r) => r.id === collection.id))
    state.collections.push(collection);
  state.tags = view.state.tags;
  const attachmentUtils = globalThis.MemoNexusAttachmentUtils,
    replacements = [];
  for (const priorId of attachmentUtils.extractAttachmentReferenceIds(
    note.body,
  )) {
    const source = view.state.attachments.find(
      (a) => a.id === priorId && a.memoId === note.id,
    );
    if (!source)
      throw new Error("原稿の添付本体を確認できません。原稿を保持しました");
    const newId = crypto.randomUUID();
    replacements.push({ sourceId: priorId, id: newId });
    state.attachments.push({ ...source, id: newId, memoId: id });
  }
  const tags = note.tags || [];
  if (tags.some((tag) => !state.tags.some((row) => row.id === tag)))
    throw new Error("原稿のタグ定義が不足しています");
  state.notes = [
    {
      id,
      title: note.title,
      body: attachmentUtils.remapImportedAttachmentReferences(
        note.body,
        replacements,
      ),
      revision: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      collectionId: collection.id,
      tags,
    },
  ];
  await showPlan(await encode(state, view.coverage, id));
});
