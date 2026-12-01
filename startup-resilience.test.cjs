"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  withDeadline, createJournal, snapshot, collectEmergencyBackup, serialize, STORE_NAMES
} = require("./startup-resilience.js");
test("permanently unresolved permission is bounded", async () => {
  await assert.rejects(withDeadline(() => new Promise(() => {}), 10, "permission"), (e) => e.code === "STARTUP_TIMEOUT" && e.stage === "permission");
});
test("late success and failure cannot change result once timed out", async () => {
  let succeed, fail;
  const first = withDeadline(() => new Promise((r) => { succeed = r; }), 10, "late-ok");
  const second = withDeadline(() => new Promise((_, r) => { fail = r; }), 10, "late-fail");
  await assert.rejects(first, /制限時間/);
  await assert.rejects(second, /制限時間/);
  succeed("granted");
  fail(new Error("late"));
  await new Promise((r) => setTimeout(r, 5));
});
test("journal omits user content by construction", () => {
  const journal = createJournal(2);
  journal.record("openDb", "start"); journal.record("notes", "done", 10); journal.record("tags", "timeout", 20);
  assert.deepEqual(journal.entries().map(x => x.stage), ["notes", "tags"]);
});
test("snapshot is independent of mutable input", () => {
  const original = [{ id: "1", body: "before" }];
  const safe = snapshot(original);
  original[0].body = "after";
  assert.equal(safe[0].body, "before");
});
test("binary attachment payload is retained, never silently coerced to {}", async () => {
  const value = await serialize({ data: new Blob(["a,b"], { type: "text/plain" }) });
  assert.equal(value.data.__memoNexusBinary, "base64");
  assert.equal(Buffer.from(value.data.data, "base64").toString(), "a,b");
});
test("partial recovery export describes unavailable stores without claiming compatibility", async () => {
  const payload = await collectEmergencyBackup({
    db: { objectStoreNames: { contains: () => false } },
    notes: [{ id: "one" }], getDraft: () => "draft"
  });
  assert.equal(payload.complete, false);
  assert.equal(payload.restoreCompatibility, "NOT_VERIFIED");
  assert.equal(payload.statuses.draft, "collected");
  assert.equal(STORE_NAMES.length, 7);
});

test("unavailable DB still exports readable memory snapshot without claiming completeness", async () => {
  const data = await collectEmergencyBackup({ db: null, notes: [{id:"fixture",body:"synthetic"}], collections: [{id:"c"}], getDraft: () => null });
  assert.equal(data.statuses.notes, "memory_snapshot_only");
  assert.equal(data.stores.notes[0].body, "synthetic");
  assert.equal(data.statuses.collections, "memory_snapshot_only");
  assert.equal(data.consistency, "PER_STORE_NOT_ATOMIC");
  assert.equal(data.complete, false);
});
