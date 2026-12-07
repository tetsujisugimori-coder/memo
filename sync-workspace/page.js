import { readPolicy } from "./protocol.js";
import {
  configureSync, currentSync, localIdentity, openSync, previewPacket, publishChange,
  readCommittedPacket, readHeldPacket, receivePacket, repairActive, startSync,
} from "./storage.js";

const $ = (id) => document.getElementById(id);
const status = (line) => { $("status").textContent = line; };
const value = (id) => $(id).value.trim();
const file = (id) => $(id).files[0];
let db, draft, active, busy = false;

function bind(id, run) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    $(id).disabled = true;
    try {
      db ??= await openSync();
      await run();
    } catch (error) {
      const reason = typeof error.code === "string" ? error.code : error.name;
      status(`停止：${reason}。元ファイルを保持してください。`);
    } finally {
      busy = false;
      $(id).disabled = false;
      buttons();
    }
  });
}

function buttons() {
  $("receive").disabled = !draft;
  $("publish").disabled = !active?.packet || active.meta.hold || !$("notes").value;
  $("export").disabled = !active?.file;
}

function showNote() {
  const note = active?.packet?.snapshot.state.notes[Number($("notes").value)];
  $("body").value = $("notes").value ? note.body : "";
  buttons();
}

async function refresh() {
  active = null;
  $("notes").replaceChildren(new Option("メモを選択", ""));
  $("active").textContent = "";
  showNote();
  active = await currentSync(db);
  const { meta, packet } = active;
  $("active").textContent = JSON.stringify({
    集合: meta.digest, 初回世代: meta.genesis, 現在世代: meta.head,
    世代番号: meta.generation, 受領連番: meta.positions, 保留: meta.hold,
    収録件数: packet?.snapshot.manifest.counts,
  }, null, 2);
  const notes = packet?.snapshot.state.notes ?? [];
  for (const [index, note] of notes.entries()) {
    if (note.deletedAt == null) $("notes").add(new Option(note.title, String(index)));
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function report({ status: result, id }) {
  status([result, id].filter(Boolean).join(" "));
}

bind("identity", async () => {
  $("identity-value").textContent = (await localIdentity(db)).publicPoint;
  status("公開情報を表示しました。");
});
bind("make-policy", async () => {
  const identity = await localIdentity(db);
  const peers = value("members").split(/\s+/).filter(Boolean);
  const policy = await readPolicy({ id: crypto.randomUUID(), writer: identity.device,
    publicPoints: [...new Set([identity.publicPoint, ...peers])] });
  $("policy").value = JSON.stringify(policy.value);
  $("policy-sha").value = policy.digest;
  status("集合設定とSHA-256を参加端末へ別経路で渡してください。");
});
bind("configure", async () => {
  await configureSync(db, JSON.parse(value("policy")), value("policy-sha"), value("genesis") || null);
  await refresh();
  status("参加設定を固定しました。");
});
bind("start", async () => {
  const result = await startSync(db, file("initial"), value("initial-sha"));
  await refresh();
  report(result);
});
$("incoming").addEventListener("change", () => {
  draft = null;
  $("preview-value").textContent = "";
  buttons();
});
bind("preview", async () => {
  draft = null;
  const selected = file("incoming");
  const info = await previewPacket(db, selected);
  if (selected !== file("incoming")) return;
  draft = { selected, head: info.head, wire: info.wire };
  $("preview-value").textContent = JSON.stringify(info, null, 2);
  status("受信候補を検証しました。");
});
bind("receive", async () => {
  const { selected, head, wire } = draft;
  draft = null;
  const result = await receivePacket(db, selected, head, wire);
  await refresh();
  report(result);
});
bind("refresh", async () => {
  await refresh();
  status("確定済み世代を照合しました。");
});
$("notes").addEventListener("change", showNote);
bind("publish", async () => {
  const id = active.packet.snapshot.state.notes[Number($("notes").value)].id;
  const body = $("body").value;
  const result = await publishChange(db, active.meta.head, (state) => {
    const note = state.notes.find((row) => row.id === id);
    note.body = body;
    note.revision = (note.revision ?? 0) + 1;
    note.updatedAt = Date.now();
  });
  await refresh();
  report(result);
});
bind("export", async () => {
  const now = await currentSync(db);
  if (!now.file || now.meta.head !== active.meta.head) throw new Error("世代が変更されました");
  download(now.file, `${now.meta.head}.mnsync`);
});
bind("export-history", async () => {
  const id = value("history-id");
  const historical = await readCommittedPacket(db, id);
  download(historical.file, `${id}.mnsync`);
  status(`世代 ${historical.generation} の原物。親世代 ${historical.parent ?? "なし"}。`);
});
bind("export-held", async () => {
  const id = value("held-id");
  const held = await readHeldPacket(db, id);
  if (!held) throw new Error("隔離原物を確認できません");
  download(held.file, `${id}.mnsync-hold`);
});
bind("repair", async () => {
  const result = await repairActive(db, file("repair-file"), value("repair-id"));
  await refresh();
  report(result);
});
status("初回は端末の公開情報を表示してください。");
