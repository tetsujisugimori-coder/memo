"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");

const format = "memo-nexus-trial-external-anchor-v1";
const current = { generation: 6, sha256: "a".repeat(64) };
const record = { format, environment: "test-env", dataset: "test-notes", generation: 6, parent: null,
  referenceSha256: current.sha256, contentSha256: "e".repeat(64), extractSha256: "b".repeat(64), save: "download-prepared",
  verification: "supported-db-contents", createdAt: "2026-12-10T10:00:00Z" };
const scenarios = [
  ["internal rollback", record, { ...current, generation: 5 }, 1, null, "internal-older-or-diverged"],
  ["late external record", { ...record, generation: 5 }, current, 1, null, "external-older-or-diverged"],
  ["entire profile rollback", record, { ...current, generation: 4, sha256: "d".repeat(64) }, 1, null, "internal-older-or-diverged"],
  ["profile absent but external record exists", record, null, 0, null, "profile-evidence-missing"],
  ["first use and simultaneous loss remain ambiguous", null, null, 0, null, "external-record-missing"],
  ["unavailable medium", null, current, 1, null, "external-record-missing"],
  ["external record corrupt", { ...record, referenceSha256: "bad" }, current, 1, null, "external-record-invalid"],
  ["same generation with different parent or bank reference", record, { ...current, sha256: "d".repeat(64) }, 1, null,
    "same-generation-different-reference"],
  ["extract differs", record, current, 1, "c".repeat(64), "extract-digest-mismatch"],
  ["paired records rolled back", record, current, 1, record.extractSha256, "reference-and-extract-match"],
  ["reference can match while extract is missing", record, current, 1, null, "reference-match-extract-unverified"],
  ["rollback inside the same bank", record, current, 1, record.extractSha256, "reference-match-content-differs", "f".repeat(64)],
  ["active DB content unavailable", record, current, 1, record.extractSha256, "reference-match-content-unverified", null],
  ["internal records disagree with retained banks", record, null, 2, null, "internal-record-unconfirmed"],
];
for (const [label, anchor, finalized, banks, extract, expected, content = record.contentSha256] of scenarios) {
  test("trial anchor: " + label, async () => {
    const { assessAnchor } = await import("./backup-workspace/trial-anchor.js");
    assert.equal(assessAnchor(anchor, { finalized, banks: Array(banks) }, extract, content), expected);
  });
}
