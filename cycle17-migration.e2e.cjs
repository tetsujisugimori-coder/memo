"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { writeFile } = require("node:fs/promises");
const path = require("node:path");
const { startServer, startDenyProxy } = require("../mr11-kit/browser-kit.cjs");
const playwrightModule = process.env.MR11_PLAYWRIGHT_MODULE || "playwright";
const { chromium } = require(playwrightModule);

async function run() {
  const id = randomUUID();
  const receipt = { spec: "SRL17-CS-CT-CU/1", runId: id, startedAt: new Date().toISOString(), node: process.version,
    playwright: require(path.join(path.dirname(require.resolve(playwrightModule)), "package.json")).version,
    platform: process.platform, checks: [] };
  const server = await startServer({ candidate: __dirname }, "candidate", []);
  const denied = [];
  const proxy = await startDenyProxy(denied, new Set([server.origin]));
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true, chromiumSandbox: true,
      proxy: { server: proxy.url, bypass: "<-loopback>" }, args: ["--disable-background-networking", "--disable-sync",
        "--disable-gpu", "--disable-software-rasterizer",
        "--disable-features=msImplicitSignin,msSingleSignOnOSForPrimaryAccount,msEdgeAccountConsistency"] });
    receipt.edge = browser.version();
    const page = await browser.newPage();
    await page.exposeFunction("logPassedCheck", name => {
      receipt.checks.push({ name, observedAt: new Date().toISOString(), verdict: "PASS" });
    });
    await page.goto(server.origin + "/backup-workspace/cycle17-migration.html");
    receipt.result = await page.evaluate(async id => {
      const { openMigrationLab } = await import("./cycle17-migration.js");
      const { fixtureState, fixtureNote } = await import("./cycle17-migration-fixture.js");
      const { decode, sha } = await import("./archive.js");
      const check = async (condition, label) => {
        if (!condition) throw new Error(label);
        await window.logPassedCheck(label);
      };
      const reject = async (operation, pattern, label) => {
        let error;
        try { await operation(); } catch (failed) { error = failed; }
        await check(pattern.test(error?.message ?? ""), label + (error ? "" : " (operation resolved)"));
      };
      let lab = await openMigrationLab(id);
      const observer = await openMigrationLab(id);
      const copyAndEdit = (record, title, body, revision) => {
        const state = structuredClone(record.state);
        const note = state.notes.find(row => row.id === fixtureNote);
        Object.assign(note, { title, body, revision });
        return state;
      };
      await lab.seed(fixtureState());
      await reject(() => lab.seed(fixtureState()), /HOLD/, "existing source cannot be reinitialized");
      const preliminary = await lab.stage();
      const source = (await lab.inspect()).source;
      const initial = await lab.readArchive(preliminary.preliminary.archiveKey);
      await check(initial.digest === preliminary.preliminary.digest, "preliminary source archive SHA-256");
      const before = copyAndEdit(source, "直前変更", "合成編集直前", 2);
      await lab.writeSource(source.version, before);
      const stop = await lab.freeze();
      const late = copyAndEdit((await lab.inspect()).source, "後着", "後着書込み", 3);
      const denyLate = label => reject(() => lab.writeSource(stop.source.version, late), /HOLD.*停止/, label);
      await denyLate("blocked writer before final capture");
      await reject(() => lab.observeStop(), /HOLD/, "initiating session cannot observe own stop");
      await reject(() => lab.finalCapture({ id: crypto.randomUUID(), stop, observer: crypto.randomUUID(), observedAt: Date.now() }),
        /HOLD.*原票/, "fabricated observation cannot authorize final capture");
      const observation = await observer.observeStop();
      const { binding, delta } = await lab.finalCapture(observation);
      await check(delta.notes[0]?.fields.includes("body") && binding.source.version === 2,
        "final source contains change committed after preliminary capture");
      await denyLate("blocked writer after final capture");
      await reject(() => lab.approve({ ...binding, generation: binding.generation + 1 }, true), /HOLD/, "candidate generation substitution refused");
      await reject(() => lab.approve(binding, false), /HOLD/, "explicit approval required");
      const approval = await lab.approve(binding, true);
      await denyLate("blocked writer after approval");
      await reject(() => lab.activate(approval, { fault: "before-commit" }), /interrupted/i, "real IndexedDB transaction abort after receipt put");
      let observed = await observer.inspect();
      await check(!observed.active && observed.meta.phase === "approved" && !observed.meta.receipt,
        "abort retains approval and source without active bank or receipt");
      lab.close();
      lab = await openMigrationLab(id);
      await reject(() => lab.activate(approval, { fault: "after-commit" }), /SAVE_UNKNOWN/, "simulated lost reply after actual commit");
      observed = await observer.inspect();
      await check(observed.meta.receipt?.approvalId === approval.id && observed.active.state.notes[0].body === before.notes[0].body,
        "separate connection reads active data and receipt after missing reply");
      await reject(() => lab.activate(approval), /HOLD/, "duplicate activation refused");
      const final = await lab.readArchive(binding.archiveKey);
      const verified = await decode(final.file);
      const originalAsset = await sha(verified.state.attachments[0].blob);
      await check(final.digest === binding.archiveSha256 && final.fingerprint === binding.candidateFingerprint &&
        await sha(observed.active.state.attachments[0].blob) === originalAsset, "candidate original and active attachment bytes match");
      await lab.releaseStop();
      await lab.writeActive(observed.active.version, copyAndEdit(observed.active, "新しい側", "新しい本文", 3));
      await lab.writeSource(observed.source.version, copyAndEdit(observed.source, "旧領域の後着", "別の本文\n![合成添付](attachment://synthetic-asset)", 2));
      const diff = await lab.compareAfterCutover();
      await check(diff.status === "CHANGED" && ["body", "title", "both-edited", "same-revision-different-content"]
        .every(field => diff.notes[0].fields.includes(field)), "classifies source late write, both edits and same-revision content divergence");
      const stale = await lab.planRescue(fixtureNote);
      const priorRescue = await lab.exportRescue(stale);
      await lab.writeActive(diff.active.version, copyAndEdit(diff.active, "さらに新しい側", "現在の正本", 4));
      await reject(() => lab.adoptRescue(stale, true), /HOLD.*正本/, "stale rescue refused against newer active revision");
      await reject(() => lab.planRescue(fixtureNote, diff), /HOLD.*表示中/, "shown comparison cannot silently change while producing rescue plan");
      const plan = await lab.planRescue(fixtureNote);
      const adopted = await lab.adoptRescue(plan, true);
      const active = (await observer.inspect()).active;
      const rescued = active.state.notes.find(row => row.id === adopted.id);
      const movedAsset = active.state.attachments.find(row => row.memoId === adopted.id);
      await check(active.state.notes.find(row => row.id === fixtureNote).body === "現在の正本" &&
        rescued?.id !== fixtureNote && rescued?.body.includes(movedAsset.id) && movedAsset.id !== "synthetic-asset" &&
        await sha(movedAsset.blob) === originalAsset && priorRescue.digest.length === 64,
        "explicit fresh-ID rescue preserves active original and remaps exact-byte attachment");
      await check((await lab.compareAfterCutover()).status === "CHANGED", "recovery does not suppress unresolved late-source difference");
      await lab.writeSource(diff.source.version, copyAndEdit(diff.source, "過去の表題", "初期本文", 7));
      await check((await lab.compareAfterCutover()).notes[0].fields.includes("higher-revision"), "higher revision with old content remains a difference");
      await check((await lab.readArchive(`${diff.source.identity}:revision:${diff.source.version}`)).fingerprint === diff.source.fingerprint,
        "previous late-source versions survive subsequent writes");
      const state = (await lab.inspect()).source;
      const missing = structuredClone(state.state);
      missing.notes = [];
      missing.attachments = [];
      await lab.writeSource(state.version, missing);
      await check((await lab.compareAfterCutover()).status === "UNKNOWN", "source note absence without a tombstone is UNKNOWN");
      lab.close();
      await check((await lab.compareAfterCutover()).status === "UNKNOWN", "source read unavailable is UNKNOWN");
      observer.close();

      const second = await openMigrationLab(id + "-release");
      const secondObserver = await openMigrationLab(id + "-release");
      await second.seed(fixtureState());
      const firstStage = await second.stage();
      await second.freeze();
      const previous = await secondObserver.observeStop();
      const first = await second.finalCapture(previous);
      const oldApproval = await second.approve(first.binding, true);
      await second.releaseStop();
      await reject(() => second.activate(oldApproval), /HOLD/, "stop release after approval prevents activation");
      await second.stage();
      await second.freeze();
      await reject(() => second.finalCapture(previous), /HOLD/, "prior stop observation cannot be reused");
      const newCapture = await second.finalCapture(await secondObserver.observeStop());
      await reject(() => second.approve(first.binding, true), /HOLD/, "prior candidate approval binding cannot be reused");
      const newApproval = await second.approve(newCapture.binding, true);
      const originalNow = Date.now;
      try {
        Date.now = () => newCapture.binding.expiresAt;
        await reject(() => second.activate(newApproval), /HOLD/, "expired approval cannot activate (logical clock test)");
      } finally { Date.now = originalNow; }
      const concurrent = await Promise.allSettled([second.activate(newApproval), secondObserver.activate(newApproval)]);
      await check(concurrent.filter(row => row.status === "fulfilled").length === 1, "concurrent activation admits exactly one commit");
      const firstArchived = await second.readArchive(firstStage.preliminary.archiveKey);
      await check(firstArchived.digest === firstStage.preliminary.digest, "restarted migration retains earlier raw archive");
      second.close();
      secondObserver.close();

      const { advanceEditorTransfer } = await import("./storage.js");
      await reject(() => advanceEditorTransfer(null, null, { phase: "active" }), /HOLD/, "product legacy activation entry point fails closed");
      return { initialDigest: initial.digest, finalDigest: final.digest, attachmentDigest: originalAsset, migrationTicket: binding.ticket };
    }, id);
    receipt.status = "PASS";
    assert.ok(receipt.checks.length >= 25);
  } catch (error) {
    receipt.status = "FAIL";
    receipt.error = error.stack;
    throw error;
  } finally {
    if (browser) await browser.close();
    await proxy.close();
    await server.close();
    receipt.deniedOtherRequests = denied.length;
    receipt.finishedAt = new Date().toISOString();
    const bytes = JSON.stringify(receipt, null, 2) + "\n";
    if (process.env.SRL17_MIGRATION_RESULTS) await writeFile(process.env.SRL17_MIGRATION_RESULTS, bytes, { flag: "wx" });
    process.stdout.write(bytes);
    process.stdout.write("result_sha256=" + createHash("sha256").update(bytes).digest("hex") + "\n");
  }
}

run().catch(error => { process.stderr.write(error.message + "\n"); process.exitCode = 1; });
