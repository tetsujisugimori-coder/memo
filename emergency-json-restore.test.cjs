"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const restore = require("./emergency-json-restore.js");
const backup = () => ({
  format: "memo-nexus-emergency-readonly", version: 1,
  exportedAt: "2026-11-30T00:00:00.000Z", complete: false,
  statuses: { notes: "collected", collections: "collected", attachments: "collected", tags: "failed" },
  stores: { notes: [{ id: "n1", title: "a", body: "safe" }], collections: [{ id: "c1", name: "sample" }], attachments: [] }
});
test("emergency JSON validates the version and candidate IDs", () => {
  const plan = restore.parseBackup(JSON.stringify(backup()));
  assert.equal(plan.total, 2);
  assert.equal(plan.sourceCompleteness, "SOURCE_REPORTS_PARTIAL");
  assert.deepEqual(plan.groups.tags, []);
  const dup = backup();
  dup.stores.notes.push({ id: "n1", body: "other" });
  assert.throws(() => restore.parseBackup(dup), /重複/);
  assert.throws(() => restore.parseBackup({ format: "other", version: 1 }), /緊急JSON/);
});
test("base64 attachment bytes round trip and malformed bytes are rejected", async () => {
  const b = restore.revive({ __memoNexusBinary: "base64", mimeType: "image/png", size: 4, data: "AQIDBA==" });
  assert.ok(b instanceof Blob);
  assert.deepEqual([...new Uint8Array(await b.arrayBuffer())], [1,2,3,4]);
  assert.throws(() => restore.revive({ __memoNexusBinary:"base64", size: 4, data:"AQID" }), /バイト数/);
  assert.throws(() => restore.revive({ __memoNexusOmitted: "file-system-handle" }), /除外/);
});
