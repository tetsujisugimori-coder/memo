"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
test("fixed report stage forwards a nonzero exit code", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fixed-report-stage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = spawnSync(process.execPath, ["scripts/fixed-report-stage.cjs", "test-failure", process.execPath,
    "-e", "process.exit(7)"], { cwd: path.resolve(__dirname, ".."), env: { ...process.env, TRACK_A_OUT: dir }, encoding: "utf8" });
  assert.equal(run.status, 7, run.stderr);
  const receipt = JSON.parse(fs.readFileSync(path.join(dir, "test-failure.json"), "utf8"));
  assert.equal(receipt.exit_code, 7);
  assert.equal(receipt.status, "FAIL");
});
test("CI fixed report pipeline must propagate the tested command's failure", () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, "../.github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
  assert.match(workflow, /- name: Verify fixed samples\n\s+shell: bash[\s\S]*?run: \|\n\s+set -o pipefail\n[\s\S]*?npm run test:e2e:report-fixed 2>&1 \| tee/);
});
