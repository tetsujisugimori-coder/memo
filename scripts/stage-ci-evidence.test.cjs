"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { stage } = require("./stage-ci-evidence.cjs");

function fixture(t, producerState = "success") {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "memo-ci-evidence-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const source = path.join(workspace, "output");
  fs.mkdirSync(source);
  return { artifact: "startup-contrast", contract: { root: "output", expected: ["baseline.tap", "fixed.tap"] },
    workspace, source, destination: path.join(workspace, "staged"), identity: { runId: "123", jobId: 456 }, producerState };
}

test("manifest pins output set and hashes the staged bytes", t => {
  const input = fixture(t);
  fs.writeFileSync(path.join(input.source, "baseline.tap"), "old");
  fs.writeFileSync(path.join(input.source, "fixed.tap"), "new");
  const result = stage(input);
  assert.equal(result.outcome, "success");
  assert.equal(result.completeness, "PASS");
  assert.equal(result.generated[1].bytes, 3);
  assert.equal(result.generated[1].sha256, createHash("sha256").update("new").digest("hex"));
  assert.equal(result.jobId, 456);
  fs.writeFileSync(path.join(input.source, "fixed.tap"), "changed after staging");
  assert.equal(fs.readFileSync(path.join(input.destination, "fixed.tap"), "utf8"), "new");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(input.destination, "manifest.json"))), result);
});

test("missing or unexpected output is never marked complete", t => {
  const input = fixture(t);
  fs.writeFileSync(path.join(input.source, "extra.tap"), "partial");
  const result = stage(input);
  assert.equal(result.outcome, "failure");
  assert.equal(result.completeness, "PARTIAL");
  assert.deepEqual(result.missing, ["baseline.tap", "fixed.tap"]);
  assert.deepEqual(result.unexpected, ["extra.tap"]);
  assert.equal(fs.existsSync(path.join(input.destination, "extra.tap")), true);
});

test("interrupted attempts and failed identity checks are distinguishable", t => {
  const interrupted = fixture(t, "cancelled");
  assert.equal(stage(interrupted).outcome, "interrupted");
  const failed = fixture(t);
  failed.issues = ["Job identity is missing"];
  fs.writeFileSync(path.join(failed.source, "baseline.tap"), "a");
  fs.writeFileSync(path.join(failed.source, "fixed.tap"), "b");
  assert.equal(stage(failed).completeness, "PARTIAL");
});

test("old output from multiple Windows launcher runs is not accepted", t => {
  const input = fixture(t);
  input.contract = { root: "output", directories: ["launcher"], expected: ["launcher/run-*/result.log"] };
  for (const id of ["run-one", "run-two"]) {
    const directory = path.join(input.source, "launcher", id);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "result.log"), id);
  }
  const result = stage(input);
  assert.equal(result.completeness, "PARTIAL");
  assert.equal(result.generated.length, 2);
  assert.match(result.issues[0], /one launcher/);
});

test("tracked or uncleared outputs are not attributed to a failed job", t => {
  const input = fixture(t, "failure");
  input.outputPrepared = false;
  fs.writeFileSync(path.join(input.source, "baseline.tap"), "past artifact on the checkout");
  const result = stage(input);
  assert.deepEqual(result.observed, []);
  assert.deepEqual(result.generated, []);
  assert.equal(result.completeness, "UNKNOWN");
});
