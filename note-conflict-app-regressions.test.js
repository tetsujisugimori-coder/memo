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
test("first save attempt accepts a legacy note without a revision and reuses only matching attempts", () => {
  let nextId = 0;
  const context = vm.createContext({ noteConflictAttempts: new Map(), crypto: { randomUUID: () => `attempt-${++nextId}` } });
  vm.runInContext(`${between("function noteConflictAttemptId", "// UI mutation boundary")}\nglobalThis.attemptId = noteConflictAttemptId;`, context);
  const note = { id: "synthetic-note", title: "draft", body: "synthetic" };
  assert.equal(context.attemptId(note), "attempt-1");
  assert.equal(context.attemptId({ ...note }), "attempt-1");
  assert.equal(context.attemptId({ ...note, body: "changed" }), "attempt-2");
  assert.equal(context.attemptId({ ...note, revision: 1 }), "attempt-3");
});
async function restore(mirror, held = [], {
  committed = remote,
  storage = new Map([["isolated", JSON.stringify(mirror)]])
} = {}) {
  const calls = [], states = new Map();
  const context = vm.createContext({ db: {}, notes: [structuredClone(committed)], Date: class extends Date { static now() { return 4000; } },
    DRAFT_STORAGE_KEY: "isolated", RETIRED_DRAFT_MIRROR_KEY: "receipt",
    DRAFT_MAX_AGE_MS: 100000, UNCLASSIFIED_COLLECTION_ID: "collection",
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem(key, value) { assert.equal(key, "receipt"); storage.set(key, value); },
      removeItem() { assert.fail("restoration must preserve the draft slot"); }
    },
    console: { warn() {}, log() {} }, crypto: { randomUUID: () => "attempt" },
    timestampValue: (value) => Number(value), normalizeNoteRevision: (value) => Number(value) || 0,
    normalizeTagIds: (value) => value || [], collectionExists: () => true,
    noteConflictStates: states, noteConflictStore: { readDrafts: async () => held },
    putNote: async (note, options) => {
      calls.push({ route: "guarded", note, options });
      throw Object.assign(new Error("synthetic committed conflict"), { conflictDetected: true, preserved: true, recovery: {} });
    },
    persistIncomingNote: async (note) => { calls.push({ route: "unguarded-rebase", note }); },
    noteSaveFoundation: { finishPermanentDeletion() {} }, removeDraftMirrorForNote() {}
  });
  vm.runInContext(`${between("function isRetiredDraftMirror", "function scheduleDraftMirror")}\n${between("async function restoreCurrentDraftMirror", "// 削除したメモが次回起動時")}\nglobalThis.restore = restoreCurrentDraftMirror;`, context);
  const id = await context.restore();
  return { calls, states, id };
}
test("title-only stale mirror keeps its own baseline instead of silently rebasing to the latest DB", async () => {
  const mirror = { ...oldBase, title: "LOCAL TITLE", draftSavedAt: 3000, conflictBase: oldBase, conflictRequestId: "original" };
  const { calls, states } = await restore(mirror);
  assert.equal(calls.length, 1); assert.equal(calls[0].route, "guarded");
  assert.equal(calls[0].options.expectedBase.revision, 7);
  assert.equal(calls[0].note.title, "LOCAL TITLE"); assert.equal(calls[0].note.body, oldBase.body);
  assert.equal(Object.hasOwn(calls[0].note, "conflictBase"), false);
  assert.equal(states.get("memo").preserved, true);
});
test("metadata-only stale mirror also retains its own baseline", async () => {
  const mirror = { ...remote, isFlagged: true, conflictBase: oldBase, draftSavedAt: 3000 };
  const { calls } = await restore(mirror);
  assert.equal(calls.length, 1); assert.equal(calls[0].route, "guarded");
  assert.equal(calls[0].options.expectedBase.revision, 7); assert.equal(calls[0].note.isFlagged, true);
});
test("already committed mirror restores the selected memo without writing or rebasing", async () => {
  const mirror = { ...remote, conflictBase: oldBase, draftSavedAt: 3000 };
  const { calls, id } = await restore(mirror);
  assert.equal(id, "memo"); assert.equal(calls.length, 0);
});
test("a mirror that matched the saved note stays retired after a later save and restart", async () => {
  const mirror = { ...remote, mirrorId: "restart-mirror", conflictBase: oldBase, draftSavedAt: 3000 };
  const raw = JSON.stringify(mirror);
  const storage = new Map([["isolated", raw]]);
  const first = await restore(mirror, [], { storage });
  assert.equal(first.id, "memo");
  assert.deepEqual(first.calls, []);

  const committed = { ...remote, body: "later saved body", revision: 9 };
  const second = await restore(mirror, [], { committed, storage });
  assert.equal(second.id, "memo");
  assert.deepEqual(second.calls, []);
  assert.equal(second.states.size, 0);
  assert.equal(storage.get("receipt"), mirror.mirrorId);
  assert.equal(storage.get("isolated"), raw);

  const concurrent = { ...mirror, mirrorId: "other-draft", body: "unsaved text in another tab" };
  const concurrentRaw = JSON.stringify(concurrent);
  storage.set("isolated", concurrentRaw);
  const third = await restore(concurrent, [], { committed, storage });
  assert.equal(third.calls.length, 1);
  assert.equal(third.calls[0].route, "guarded");
  assert.equal(third.calls[0].options.expectedBase.revision, oldBase.revision);
  assert.equal(third.calls[0].note.body, concurrent.body);
  assert.equal(third.states.get("memo").preserved, true);
  assert.equal(storage.get("receipt"), mirror.mirrorId);
  assert.equal(storage.get("isolated"), concurrentRaw);
});
test("a selection-only mirror keeps the memo selected without restoring old content", async () => {
  const mirror = { ...oldBase, mirrorId: "old-selection", selectionOnly: true, conflictBase: oldBase, draftSavedAt: 3000 };
  const { calls, states, id } = await restore(mirror);
  assert.equal(id, "memo");
  assert.deepEqual(calls, []);
  assert.equal(states.size, 0);
});
test("mirror retirement cannot discard a newer local revision or a concurrent tab's draft", () => {
  const own = { mirrorId: "own", body: "older local edit" };
  const other = { mirrorId: "other", body: "uncommitted other tab edit" };
  const ownRaw = JSON.stringify(own), otherRaw = JSON.stringify(other);
  let raw = ownRaw, receipt, interleave = false, terminal = false;
  const context = vm.createContext({
    DRAFT_STORAGE_KEY: "shared", RETIRED_DRAFT_MIRROR_KEY: "receipt",
    lastReplaceableDraftMirror: { noteId: "memo", revision: 8, mirrorId: own.mirrorId, raw: ownRaw },
    noteSaveFoundation: { isTerminal: () => terminal }, noteConflictStates: new Map(),
    localStorage: {
      getItem(key) {
        if (key === "receipt") return receipt;
        const observed = raw;
        if (interleave) raw = otherRaw;
        return observed;
      },
      setItem(key, value) { assert.equal(key, "receipt"); receipt = value; },
      removeItem() { assert.fail("retirement must not delete the shared slot"); }
    }
  });
  vm.runInContext(between("function retireSupersededDraftMirror", "function scheduleDraftMirror"), context);
  context.retireSupersededDraftMirror({ noteId: "memo", revision: 7 });
  assert.equal(receipt, undefined);
  terminal = true;
  context.retireSupersededDraftMirror({ noteId: "memo", revision: 8 });
  assert.equal(receipt, undefined);
  terminal = false;
  interleave = true;
  context.retireSupersededDraftMirror({ noteId: "memo", revision: 8 });
  assert.equal(raw, otherRaw);
  assert.equal(context.isRetiredDraftMirror(other), false);
  assert.equal(context.isRetiredDraftMirror(own), true);
});
test("same-body other-title recovery is not incorrectly accepted as the mirror's preserved draft", async () => {
  const mirror = { ...oldBase, title: "LOCAL TITLE", draftSavedAt: 3000, conflictBase: oldBase };
  const { calls } = await restore(mirror, [{ body: mirror.body, title: "DIFFERENT TITLE", snapshot: { ...mirror, title: "DIFFERENT TITLE" } }]);
  assert.equal(calls.length, 1); assert.equal(calls[0].route, "guarded");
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
  const context = vm.createContext({ noteStoredSnapshots: snapshots, noteSaveBases: bases, noteConflictStates: new Map(), confirmedSaveRevisions: new Map(),
    cloneNoteSnapshot: structuredClone, normalizeNoteRevision: (value) => value || 0,
    noteSaveFoundation: { getState: () => ({ dirty: false, activeRevision: null, pendingRevision: null }), registerNote: () => ({ dirty: false }) } });
  vm.runInContext(`${between("function registerNoteSaveState", "function rememberNoteDraft")}\nglobalThis.register = registerNoteSaveState;`, context);
  context.register(rawNote);
  assert.equal(bases.get("memo").revision, 7);
  context.register(rawNote, { adoptStoredBase: true });
  assert.equal(bases.get("memo").revision, 8); assert.equal(bases.get("memo").body, "REMOTE BODY");
});
