"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { readFile, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { startServer, startDenyProxy } = require(process.env.MR11_BROWSER_KIT_PATH ||
  "../mr11-kit/browser-kit.cjs");
const playwrightModule = process.env.MR11_PLAYWRIGHT_MODULE || "playwright";
const { chromium } = require(playwrightModule);

async function run() {
  const runId = randomUUID();
  const receipt = { spec: "SRL18-DG/1", runId, startedAt: new Date().toISOString(), node: process.version,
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
    const record = name => {
      receipt.checks.push({ name, observedAt: new Date().toISOString(), verdict: "PASS" });
    };
    await page.exposeFunction("logPassedCheck", record);
    await page.goto(server.origin + "/backup-workspace/cycle17-migration.html");
    receipt.result = await page.evaluate(async id => {
      const { openMigrationLab } = await import("./cycle17-migration.js");
      const { fixtureState, fixtureNote } = await import("./cycle17-migration-fixture.js");
      const { decode, sha } = await import("./archive.js");
      async function check(condition, label) {
        if (!condition) throw new Error(label);
        await window.logPassedCheck(label);
      }
      async function reject(operation, pattern, label) {
        let message = "";
        try { await operation(); } catch (error) { message = error.message; }
        await check(pattern.test(message), label + (message ? "" : " (operation resolved)"));
      }
      async function setup(label) {
        const lab = await openMigrationLab(label);
        const peer = await openMigrationLab(label);
        await lab.seed(fixtureState());
        await lab.stage();
        await lab.freeze();
        const { binding } = await lab.finalCapture(await peer.observeStop());
        await lab.activate(await lab.approve(binding, true));
        await lab.releaseStop();
        return { lab, peer, binding };
      }
      function note(state) { return state.notes.find(row => row.id === fixtureNote); }
      function addBody(row, text) {
        const state = structuredClone(row.state);
        note(state).body += "\n" + text;
        return state;
      }
      function changeAttachment(row, firstByte) {
        const state = structuredClone(row.state);
        state.attachments[0].blob = new Blob([Uint8Array.of(firstByte, 17, 121, 219)],
          { type: "application/octet-stream" });
        return state;
      }
      function removeArchive(label, key) {
        return new Promise((resolve, rejectRemoval) => {
          const operation = indexedDB.open("srl17-synthetic-migration:" + label, 1);
          operation.onerror = () => rejectRemoval(operation.error);
          operation.onsuccess = () => {
            const db = operation.result;
            const tx = db.transaction("archives", "readwrite");
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => { db.close(); rejectRemoval(tx.error); };
            tx.objectStore("archives").delete(key);
          };
        });
      }

      const first = await setup(id);
      let lab = first.lab;
      const { peer, binding } = first;
      const original = (await lab.inspect()).source;
      const startingMonitor = await lab.pollMonitor();
      await check(startingMonitor.status === "MATCH" && startingMonitor.through.version === original.version,
        "monitor starts at fingerprinted cutover baseline");
      lab.close();
      await check((await lab.pollMonitor()).status === "UNKNOWN", "closed monitoring connection cannot report no differences");

      // A pending fixture from an absent observer arrives after the observer has stopped and then reverts.
      await peer.writeSource(original.version, addBody(original, "合成の遅延保存"));
      await peer.writeSource(original.version + 1, original.state);
      lab = await openMigrationLab(id);
      const resumed = await lab.pollMonitor();
      await check(resumed.status === "MATCH" && resumed.steps.length === 2 &&
        resumed.steps.every(step => step.status === "CHANGED") && resumed.poll === startingMonitor.poll + 1,
        "resumed monitor sees delayed intermediate edits despite equal final snapshot");
      const recovered = await lab.exportMonitorRevision(original.version + 1);
      const { state: recoveredState } = await decode(recovered.file);
      await check(note(recoveredState).body.endsWith("合成の遅延保存") &&
        await sha(recoveredState.attachments[0].blob) === await sha(original.state.attachments[0].blob),
        "observed intermediate revision exports original attachment bytes");
      await reject(() => lab.exportMonitorRevision(original.version + 3), /HOLD/, "unobserved revision cannot be exported as verified");

      const before = await lab.inspect();
      const older = changeAttachment(before.source, 7);
      await lab.writeSource(before.source.version, older);
      await peer.writeActive(before.active.version, addBody(before.active, "新版の本文"));
      const difference = await lab.compareAfterCutover();
      await check(["attachment-only", "attachment-changed", "both-edited", "same-revision-different-content"]
        .every(field => difference.notes[0].fields.includes(field)), "attachment-only and both-sided same-revision differences");
      const plan = await lab.planRescue(fixtureNote, difference);
      await reject(() => lab.adoptRescue(plan, false), /HOLD/, "approval remains explicit");
      await reject(() => lab.adoptRescue(plan, true, { fault: "before-commit" }), /interrupted/i,
        "IndexedDB rescue rolls back after receipt request and before commit");
      const beforeRetry = await peer.inspect();
      await check(beforeRetry.active.version === difference.active.version && beforeRetry.active.state.notes.length === 1 &&
        (await peer.readRescueReceipt(plan.operationId)) === null, "abort leaves no additional draft or receipt");

      await reject(() => lab.adoptRescue(plan, true, { fault: "after-commit" }), /SAVE_UNKNOWN/,
        "lost reply injected only after IndexedDB committed rescue");
      lab.close();
      lab = await openMigrationLab(id);
      const committed = await lab.readRescueReceipt(plan.operationId);
      await check(committed?.id === (await lab.readLastRescueReceipt()).id &&
        committed.rescued.version === beforeRetry.active.version + 1 && committed.baselineSha256 === binding.archiveSha256,
        "new connection finds original rescue receipt and checks both saved archives");
      const replan = await lab.planRescue(fixtureNote, await lab.compareAfterCutover());
      const replayed = await lab.adoptRescue(replan, true);
      const after = await lab.inspect();
      await check(replan.operationId === plan.operationId && replayed.id === committed.id &&
        after.active.version === beforeRetry.active.version + 1 && after.active.state.notes.length === 2,
        "retry after reopen returns same rescued ID without another active generation");
      await check(note(after.active.state).body.endsWith("新版の本文") &&
        await sha(after.active.state.attachments.find(row => row.memoId === committed.id).blob) === await sha(older.attachments[0].blob),
        "newer manuscript preserved and rescued attachment matches source bytes");

      await peer.writeSource(after.source.version, changeAttachment(after.source, 8));
      const twice = await lab.compareAfterCutover();
      const [firstPlan, secondPlan] = await Promise.all([lab.planRescue(fixtureNote, twice), peer.planRescue(fixtureNote, twice)]);
      const [one, two] = await Promise.all([lab.adoptRescue(firstPlan, true), peer.adoptRescue(secondPlan, true)]);
      const afterRace = await peer.inspect();
      await check(one.id === two.id && one.id !== committed.id && afterRace.active.version === after.active.version + 1,
        "two independent connections commit one copy for one changed attachment version");

      const deletion = structuredClone(afterRace.source.state);
      deletion.notes = [];
      deletion.attachments = [];
      deletion["note-tombstones"] = [{ noteId: fixtureNote, deletionId: "synthetic-deletion", schemaVersion: 1,
        deletedAt: 1700000000010 }];
      await peer.writeSource(afterRace.source.version, deletion);
      const deleted = await lab.compareAfterCutover();
      await check(["deletion", "tombstone", "delete-edit-conflict"].every(field => deleted.notes[0].fields.includes(field)),
        "old deletion conflicts with live newer edit");
      const tombstonePlan = await lab.planRescue(fixtureNote, deleted);
      const tombstone = await decode((await lab.exportRescue(tombstonePlan)).file);
      await reject(() => lab.adoptRescue(tombstonePlan, true), /HOLD.*削除/, "deletion cannot overwrite active manuscript");
      await check(tombstone.state["note-tombstones"].length === 1 && note((await peer.inspect()).active.state).body.endsWith("新版の本文"),
        "deletion remains available as a separate archive and active edit survives");

      await removeArchive(id, binding.archiveKey);
      await check((await lab.compareAfterCutover()).status === "UNKNOWN" && (await lab.pollMonitor()).status === "UNKNOWN",
        "missing comparison baseline cannot yield a clean monitor result");
      lab.close();
      peer.close();

      const gapId = id + "-gap";
      const gap = await setup(gapId);
      const anchor = (await gap.lab.inspect()).source;
      const checkpoint = await gap.lab.pollMonitor();
      await gap.peer.writeSource(anchor.version, addBody(anchor, "中間世代"));
      await gap.peer.writeSource(anchor.version + 1, addBody(anchor, "後着世代"));
      const gapDiff = await gap.lab.compareAfterCutover();
      const stale = await gap.lab.planRescue(fixtureNote, gapDiff);
      await gap.peer.writeSource(anchor.version + 2, addBody(anchor, "表示後に変更"));
      await reject(() => gap.lab.adoptRescue(stale, true), /HOLD.*変わりました/, "source changed between display and rescue commit");
      await removeArchive(gapId, anchor.identity + ":revision:" + (anchor.version + 1));
      const gapResult = await gap.lab.pollMonitor();
      await check(gapResult.status === "UNKNOWN" && (await gap.lab.inspect()).monitor.through.version === checkpoint.through.version,
        "missing intermediate archive holds monitoring checkpoint");
      gap.lab.close();
      gap.peer.close();
      return { initialGeneration: original.version, recoveredGeneration: original.version + 1,
        recoveredArchiveSha256: recovered.digest, rescueOperation: committed.operationId };
    }, runId);
    const uiLabel = runId + "-ui";
    await page.locator("#lab-name").fill(uiLabel);
    for (const id of ["connect", "stage", "freeze", "capture"]) await page.locator("#" + id).click();
    await page.locator("#approve").check();
    for (const id of ["activate", "release", "monitor-toggle"]) await page.locator("#" + id).click();
    await page.waitForFunction(() => document.querySelector("#monitor-status").textContent.includes("MATCH"));
    await page.locator("#monitor-toggle").click();
    record("GUI starts and stops observation after showing baseline check");
    await page.context().setOffline(true);
    await page.locator("#write-source").click();
    await page.waitForFunction(() => document.querySelector("#status").textContent.includes("合成原稿の保存"));
    await page.context().setOffline(false);
    for (const id of ["monitor-poll", "compare", "rescue"]) await page.locator("#" + id).click();
    await page.waitForFunction(() => document.querySelector("#rescue-receipt").textContent.includes("最新の救済受領票"));
    record("GUI detects and rescues the synthetic old-side write after offline reconnect");
    await page.locator("#monitor-version").fill("2");
    const [archive] = await Promise.all([page.waitForEvent("download"), page.locator("#monitor-export").click()]);
    const archiveBytes = await readFile(await archive.path());
    assert.equal(archiveBytes.subarray(0, 8).toString("ascii"), "MNBACK01");
    record("GUI exports monitored revision as a local MNBACK01 archive");
    await page.reload();
    await page.locator("#lab-name").fill(uiLabel);
    await page.locator("#connect").click();
    await page.waitForFunction(() => document.querySelector("#rescue-receipt").textContent.includes("最新の救済受領票") &&
      document.querySelector("#monitor-status").textContent.includes("再照合待ち"));
    record("GUI reopens last receipt and marks old checkpoint for revalidation");
    receipt.status = "PASS";
    assert.ok(receipt.checks.length >= 24);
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
    if (process.env.SRL18_RECOVERY_RESULTS) await writeFile(process.env.SRL18_RECOVERY_RESULTS, bytes, { flag: "wx" });
    process.stdout.write(bytes);
    process.stdout.write("result_sha256=" + createHash("sha256").update(bytes).digest("hex") + "\n");
  }
}

run().catch(error => { process.stderr.write(error.message + "\n"); process.exitCode = 1; });
