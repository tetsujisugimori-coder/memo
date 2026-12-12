"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const { matches } = require("./note-conflict-store.js");
const source = fs.readFileSync(process.env.MEMO_SAVE_TEST_APP_SOURCE || "app.js", "utf8");
function between(start, end) {
  const at = source.indexOf(start), until = source.indexOf(end, at);
  assert.ok(at >= 0 && until > at);
  return source.slice(at, until);
}
const oldBase = { id: "memo", title: "base", body: "same body", revision: 7, collectionId: "collection", tags: [], isFlagged: false, deletedAt: null, updatedAt: 1000 };
const remote = { ...oldBase, title: "REMOTE TITLE", revision: 8, updatedAt: 2000 };
async function restore(mirror, committed = remote) {
  const calls = [], states = new Map();
  const context = vm.createContext({ db: {}, DRAFT_STORAGE_KEY: "isolated", Blob,
    localStorage: { getItem: () => JSON.stringify(mirror), removeItem() { throw Error("must not erase mirror"); } },
    console: { warn() {} }, sha256FileBytes: async (blob) => require("node:crypto").createHash("sha256").update(await blob.text()).digest("hex"),
    noteConflictOwnerId: "isolated", noteConflictStates: states, orphanConflictSelection: null,
    withNormalizedMemoTags: (record) => record, withNormalizedFlag: (record) => record,
    noteConflictStore: { async preserveDraftMirror({ note, base, requestId, matchesCommitted }) {
      const records = committed && matchesCommitted(committed, note) ? undefined : { draft: { body: note.body, title: note.title } };
      calls.push({ note, base, requestId, records });
      return { committed, records };
    } }
  });
  vm.runInContext(`${between("async function restoreCurrentDraftMirror", "// 削除したメモが次回起動時")}\nglobalThis.restore = restoreCurrentDraftMirror;`, context);
  const id = await context.restore();
  return { calls, states, id, orphan: context.orphanConflictSelection };
}
test("title-only stale mirror keeps its own baseline instead of silently rebasing to the latest DB", async () => {
  const mirror = { ...oldBase, title: "LOCAL TITLE", draftSavedAt: 3000, conflictBase: oldBase, conflictRequestId: "original" };
  const { calls, states } = await restore(mirror);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].base.revision, 7);
  assert.equal(calls[0].note.title, "LOCAL TITLE"); assert.equal(calls[0].note.body, oldBase.body);
  assert.equal(Object.hasOwn(calls[0].note, "conflictBase"), false);
  assert.equal(states.get("memo").preserved, true);
});
test("metadata-only stale mirror also retains its own baseline", async () => {
  const mirror = { ...remote, isFlagged: true, conflictBase: oldBase, draftSavedAt: 3000 };
  const { calls } = await restore(mirror);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].base.revision, 7); assert.equal(calls[0].note.isFlagged, true);
});
test("already committed mirror restores the selected memo without writing or rebasing", async () => {
  const mirror = { ...remote, conflictBase: oldBase, draftSavedAt: 3000 };
  const { calls, id } = await restore(mirror);
  assert.equal(id, "memo"); assert.equal(calls[0].records, undefined);
});
test("a changed mirror with the current baseline also holds for explicit review", async () => {
  const mirror = { ...remote, title: "LOCAL TITLE", draftSavedAt: 3000, conflictBase: remote };
  const { calls, states } = await restore(mirror);
  assert.equal(calls[0].base.revision, 8);
  assert.equal(states.get("memo").recovery.draft.title, "LOCAL TITLE");
});
test("a mirror for a missing note is held without recreating the memo", async () => {
  const { id, orphan } = await restore(oldBase, null);
  assert.equal(id, null);
  assert.equal(orphan.recovery.draft.body, oldBase.body);
});
test("readonly DB/backup read cannot advance the displayed editor's CAS baseline", async () => {
  const raw = { ...remote, body: "REMOTE BODY" }, bases = new Map([["memo", structuredClone(oldBase)]]);
  const snapshots = new WeakMap();
  const context = vm.createContext({ noteSaveBases: bases, noteStoredSnapshots: snapshots,
    noteSaveFoundation: { getState: () => ({ dirty: false, activeRevision: null, pendingRevision: null }) }, noteConflictStates: new Map(),
    cloneNoteSnapshot: structuredClone, withNormalizedFlag: (row) => ({ ...row }), withNormalizedMemoTags: (row) => ({ ...row }), compareDateTimes: () => 0,
    tx: () => ({ getAll() { const request = { result: [structuredClone(raw)] }; queueMicrotask(() => request.onsuccess()); return request; } }) });
  vm.runInContext(`${between("function getStoredNotes()", "function getStoredNoteSnapshots")}\nglobalThis.read = getStoredNotes;`, context);
  const returned = await context.read();
  assert.equal(returned[0].body, "REMOTE BODY");
  assert.equal(bases.get("memo").body, "same body"); assert.equal(bases.get("memo").revision, 7);
  assert.equal(matches(bases.get("memo"), raw, "memo"), false);
  assert.equal(snapshots.get(returned[0]).revision, 8);
});
test("explicitly adopting a stored snapshot advances the baseline; ordinary register does not", () => {
  const rawNote = { ...remote, body: "REMOTE BODY" }, snapshots = new WeakMap([[rawNote, { ...rawNote }]]);
  const bases = new Map([["memo", { ...oldBase }]]);
  const context = vm.createContext({ noteStoredSnapshots: snapshots, noteSaveBases: bases, noteConflictStates: new Map(),
    cloneNoteSnapshot: structuredClone, normalizeNoteRevision: (value) => value || 0,
    noteSaveFoundation: { getState: () => ({ dirty: false, activeRevision: null, pendingRevision: null }), registerNote: () => ({ dirty: false }) } });
  vm.runInContext(`${between("function registerNoteSaveState", "function rememberNoteDraft")}\nglobalThis.register = registerNoteSaveState;`, context);
  context.register(rawNote);
  assert.equal(bases.get("memo").revision, 7);
  context.register(rawNote, { adoptStoredBase: true });
  assert.equal(bases.get("memo").revision, 8); assert.equal(bases.get("memo").body, "REMOTE BODY");
});
