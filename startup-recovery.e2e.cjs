"use strict";
// Synthetic browser fault control. No real profiles, files, user memos, OAuth or remote storage.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require("playwright");
const root = __dirname;
const baselineHead = "08572bb0f888c5e8b6f57f3c1aefe98fbf5d2e4d";
const fixture = [
  "const fsAdapter = window.MemoNexusLocalFsAdapter;",
  "const originalGetConfig = fsAdapter.getConfig;",
  "const originalInitializeLocalTarget = fsAdapter.initializeLocalTarget;",
  "const syntheticHandle = { name: 'fixture-only', kind: 'directory', isSameEntry: async (other) => other === syntheticHandle };",
  "fsAdapter.getConfig = (db, store, key) => window.__permissionFixture === 'config-stall' && key === 'state' ? new Promise(() => {}) : key === 'directoryHandle' ? Promise.resolve(syntheticHandle) : originalGetConfig(db, store, key);",
  "fsAdapter.initializeLocalTarget = async (db, store) => {",
  "  if (window.__permissionFixture === 'config-stall') return new Promise(() => {});",
  "  let result = await originalInitializeLocalTarget(db, store);",
  "  if (result.writeBlock || result.migrationError) return result;",
  "  if (!result.binding) {",
  "    await fsAdapter.selectLocalTarget(db, store, {name: 'fixture-only', kind: 'directory'}, async () => true, () => true);",
  "    result = await originalInitializeLocalTarget(db, store);",
  "  }",
  "  return {...result, handle: syntheticHandle};",
  "};",
  "fsAdapter.supportStatus = () => ({ supported: true, reason: '' });",
  "fsAdapter.queryPermission = () => new Promise((resolve, reject) => {",
  "  const mode = window.__permissionFixture || 'never';",
  "  if (mode === 'never') return;",
  "  if (mode === 'exception') return reject(new Error('fixture permission exception'));",
  "  if (mode === 'late-granted') return setTimeout(() => resolve('granted'), 900);",
  "  if (mode === 'late-rejected') return setTimeout(() => reject(new Error('late fixture rejection')), 900);",
  "  resolve(mode);",
  "});"
].join("\n");
function serverFile(req, res) {
  const relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
  fs.readFile(file, (error, bytes) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : "application/javascript",
      "Cache-Control": "no-store" });
    res.end(bytes);
  });
}
async function seed(page) {
  return page.evaluate(async () => {
    const initial = await getStoredNotes();
    const numberToAdd = Math.max(0, 673 - initial.length);
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("notes", "readwrite");
      const store = transaction.objectStore("notes");
      for (let i = 0; i < numberToAdd; i++) {
        store.put({
          id: "synthetic-20261129-" + i, title: "Synthetic " + i,
          body: "SYNTHETIC " + i, createdAt: Date.now(), updatedAt: Date.now(),
          bodyUpdatedAt: Date.now(), collectionId: "unclassified", tags: [], deletedAt: null,
          revision: 1
        });
      }
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("local-config", "readwrite");
      transaction.objectStore("local-config").put({ key: "settings", value: { enabled: true } });
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    const matchingNote = (await getStoredNotes()).find((n) => n.id === "synthetic-20261129-0");
    localStorage.setItem("memo-nexus-current-draft", JSON.stringify({ ...matchingNote, draftSavedAt: Date.now() }));
    return (await getStoredNotes()).length;
  });
}
async function configure(page, mode, { legacy = false, stalledTags = false } = {}) {
  await page.route("**/local-fs-adapter.js?*", async (route) => {
    const data = fs.readFileSync(path.join(root, "local-fs-adapter.js"), "utf8") + "\n" + fixture;
    await route.fulfill({ status: 200, contentType: "application/javascript", body: data });
  });
  await page.route("**/startup-resilience.js?*", async (route) => {
    const source = fs.readFileSync(path.join(root, "startup-resilience.js"), "utf8")
      .replace("localInit: 12000", "localInit: 1500")
      .replace("permission: 4000", "permission: 250")
      .replace("localConfig: 3000", "localConfig: 300")
      .replace("tags: 10000", "tags: 600");
    await route.fulfill({ status: 200, contentType: "application/javascript", body: source });
  });
  if (legacy || stalledTags) {
    const original = legacy
      ? execFileSync("git", ["show", baselineHead + ":app.js"], { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
      : fs.readFileSync(path.join(root, "app.js"), "utf8");
    const replacement = stalledTags
      ? original.replace("const rawStored = await getRawTagDefinitions();",
        "await new Promise((resolve) => { window.__resumeStartupTags = resolve; }); const rawStored = await getRawTagDefinitions(); window.__startupTagReadReturned = true;")
        .replace("function putTagDefinitions(items) {", "function putTagDefinitions(items) { window.__startupTagWrites = (window.__startupTagWrites || 0) + 1;")
      : original;
    if (stalledTags) assert.notEqual(replacement, original, "tag fault injection must match");
    await page.route("**/app.js?*", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: replacement }));
  }
  await page.addInitScript((fixtureMode) => { window.__permissionFixture = fixtureMode; }, mode);
}
(async () => {
  const server = http.createServer(serverFile);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  try {
    const engines = process.env.STARTUP_EDGE_ONLY === "1" ? [["msedge", chromium]] : [["chromium", chromium], ["webkit", webkit]];
    for (const [engineName, browserType] of engines) {
      const browser = await browserType.launch({ headless: true, ...(engineName === "msedge" ? {channel:"msedge"} : {}) });
      console.log("browser", engineName, browser.version(), process.platform);
      const context = await browser.newContext({ acceptDownloads: true });
      try {
        const seedPage = await context.newPage();
        await configure(seedPage, "granted", { legacy: true });
        await seedPage.goto(url, { waitUntil: "domcontentloaded" });
        await seedPage.locator("#appStartupGuard").waitFor({ state: "hidden", timeout: 25000 });
        assert.equal(await seedPage.evaluate(() => db.version), 7);
        const count = await seed(seedPage);
        assert.equal(count, 673);
        await seedPage.close();
        const legacy = await context.newPage();
        await configure(legacy, "never", { legacy: true });
        await legacy.goto(url, { waitUntil: "domcontentloaded" });
        await legacy.waitForTimeout(1700);
        assert.equal(await legacy.locator("#appStartupGuard").isVisible(), true, engineName + ": legacy must hang");
        assert.match(await legacy.locator("#appStartupTitle").innerText(), /メモを読み込んでいます/);
        await legacy.close();
        for (const mode of ["never", "denied", "prompt", "exception", "late-granted", "late-rejected"]) {
          const page = await context.newPage();
          page.on("console", msg => {
            if (msg.type() === "error" && msg.text().startsWith("Memo Nexus startup failed")) console.error(engineName, mode, msg.text());
          });
          if (mode === "never") page.once("dialog", async dialog => {
            assert.equal(dialog.type(), "confirm");
            assert.match(dialog.message(), /旧版の全タブ/);
            await dialog.accept();
          });
          await configure(page, mode);
          await page.goto(url, { waitUntil: "domcontentloaded" });
          await page.locator("#appStartupGuard").waitFor({ state: "hidden", timeout: 25000 }).catch(async error => {
            console.error(engineName, mode, await page.locator("#appStartupMessage").innerText());
            throw error;
          });
          const observed = await page.evaluate(() => ({ count: notes.length, guard: document.querySelector("#appStartupGuard").hidden }));
          assert.equal(await page.evaluate(() => db.version), 8);
          assert.equal(observed.count, 673, engineName + "/" + mode + ": preserved note count");
          assert.equal(observed.guard, true);
          await page.waitForFunction(() => ["permission-timeout", "permission-required", "error"].includes(localSaveState.status), null, { timeout: 5000 });
          assert.notEqual(await page.evaluate(() => localSaveState.status), "saved");
          await page.waitForTimeout(mode.startsWith("late-") ? 1000 : 50);
          assert.notEqual(await page.evaluate(() => localSavePermissionApprovedGeneration), await page.evaluate(() => localSaveTargetGeneration), "late approval must be ignored");
          if (mode === "never") {
            const before = await page.evaluate(() => getStoredNotes());
            const sync = await context.newPage();
            await sync.goto(url + "/sync-workspace/index.html");
            await sync.locator("#identity").click();
            await sync.locator("#status").getByText("公開情報を表示しました。").waitFor();
            assert.ok(await sync.locator("#identity-value").textContent());
            await page.bringToFront();
            await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
            assert.deepEqual(await page.evaluate(() => getStoredNotes()), before);
            assert.equal(await page.evaluate(() => localSavePermissionIsApproved()), false);
            console.log("sync identity open during startup recovery preserves ordinary notes", engineName, before.length);
            await sync.close();
          }
          await page.close();
        }
        const sticky = await context.newPage();
        await configure(sticky, "granted");
        await sticky.goto(url, { waitUntil: "domcontentloaded" });
        await sticky.locator("#appStartupGuard").waitFor({ state: "hidden", timeout: 25000 });
        await sticky.waitForFunction(() => localSavePermissionIsApproved());
        const blockedState = await sticky.evaluate(async () => {
          localSaveOutcomeUnknown = true;
          setLocalSaveState("save-unknown", { pendingChanges: true });
          await queueLocalWorkspaceSave("fixture-retry");
          await setLocalSaveEnabled(false);
          await disconnectLocalSaveFolder();
          await reconnectLocalSaveFolder();
          setLocalSaveState("saved", { pendingChanges: false });
          return { status: localSaveState.status, pending: localSaveState.pendingChanges, allowed: localSavePermissionIsApproved() };
        });
        assert.deepEqual(blockedState, { status: "save-unknown", pending: true, allowed: false });
        await sticky.evaluate(async () => {
          await localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "state", { status: "save-unknown", pendingChanges: true });
        });
        await sticky.close();
        const stalled = await context.newPage();
        await configure(stalled, "config-stall");
        await stalled.goto(url, {waitUntil:"domcontentloaded"});
        await stalled.locator("#appStartupGuard").waitFor({state:"hidden",timeout:25000});
        await stalled.waitForFunction(() => localSaveState.status === "permission-timeout");
        const blocked = await stalled.evaluate(async () => {
          await reconnectLocalSaveFolder();
          await selectLocalSaveFolder();
          await setLocalSaveEnabled(false);
          const record = await new Promise((resolve,reject) => {
            const tx = db.transaction(LOCAL_CONFIG_STORE_NAME, "readonly");
            const request = tx.objectStore(LOCAL_CONFIG_STORE_NAME).get("state");
            tx.oncomplete = () => resolve(request.result.value);
            tx.onabort = () => reject(tx.error);
          });
          return {record,approved:localSavePermissionIsApproved(),verified:localSaveConfigVerified};
        });
        assert.equal(blocked.record.status,"save-unknown");
        assert.equal(blocked.record.pendingChanges,true);
        assert.equal(blocked.approved,false);
        assert.equal(blocked.verified,false);
        await stalled.close();
        // A later page which can read the state must retain the unknown outcome.
        const reload = await context.newPage();
        await configure(reload,"granted");
        await reload.goto(url,{waitUntil:"domcontentloaded"});
        await reload.locator("#appStartupGuard").waitFor({state:"hidden",timeout:25000});
        await reload.waitForFunction(() => localSaveState.status === "save-unknown");
        assert.equal(await reload.evaluate(()=>localSavePermissionIsApproved()),false);
        await reload.evaluate(async () => {
          await localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "state", { status: "pending", pendingChanges: true });
        });
        await reload.close();

        const writer = await context.newPage();
        const contender = await context.newPage();
        for (const page of [writer, contender]) {
          await configure(page, "granted");
          await page.goto(url, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => localSavePermissionIsApproved());
        }
        const claims = await Promise.all([writer, contender].map((page, index) => page.evaluate(
          (owner) => localFs.claimWriteIntent(db, LOCAL_CONFIG_STORE_NAME, owner), "synthetic-owner-" + index
        )));
        assert.equal(claims.filter(Boolean).length, 1, "two real IndexedDB connections cannot both claim the intent");
        // Cross-tab union and selective acknowledgement must retain the other tab's exclusion.
        await Promise.all([writer, contender].map((page, index) => page.evaluate(
          (path) => localFs.appendPendingExclusion(db, LOCAL_CONFIG_STORE_NAME, path, localSaveTargetBinding),
          "notes/cross-tab-" + index + ".md"
        )));
        const preserved = await writer.evaluate(
          async () => (await localFs.getTargetExclusions(db, LOCAL_CONFIG_STORE_NAME, localSaveTargetBinding)).pending
        );
        assert.deepEqual([...preserved].sort(), ["notes/cross-tab-0.md", "notes/cross-tab-1.md"]);
        const acknowledged = await writer.evaluate(
          () => localFs.removePendingExclusions(db, LOCAL_CONFIG_STORE_NAME, ["notes/cross-tab-0.md"], localSaveTargetBinding)
        );
        assert.deepEqual(acknowledged, ["notes/cross-tab-1.md"]);
        await contender.evaluate(
          () => localFs.removePendingExclusions(db, LOCAL_CONFIG_STORE_NAME, ["notes/cross-tab-1.md"], localSaveTargetBinding)
        );
        const owner = "synthetic-owner-" + claims.indexOf(true);
        const blockedPage = claims[0] ? contender : writer;
        const guarded = await blockedPage.evaluate(async () => {
          setLocalSaveState("pending", { pendingChanges: true });
          localFs.ensureWorkspaceLayout = () => { throw new Error("contender reached filesystem"); };
          const saved = await performLocalWorkspaceSave("synthetic-contender");
          return {
            saved, marker: await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "writeIntent"),
            cleared: await localFs.completeWriteIntent(db, LOCAL_CONFIG_STORE_NAME, "wrong-owner")
          };
        });
        assert.deepEqual(guarded, { saved: false, marker: owner, cleared: false });
        await writer.close();
        await contender.close();

        const interrupted = await context.newPage();
        await configure(interrupted, "granted");
        await interrupted.goto(url, { waitUntil: "domcontentloaded" });
        await interrupted.waitForFunction(() => localSaveState.status === "save-unknown");
        assert.equal(await interrupted.evaluate(() => localSavePermissionIsApproved()), false);
        await interrupted.evaluate(() => markLocalWorkspacePending());
        assert.equal(await interrupted.evaluate(
          (intentOwner) => localFs.completeWriteIntent(db, LOCAL_CONFIG_STORE_NAME, intentOwner), owner
        ), true, "only the matching synthetic owner can clear the test marker");
        assert.equal(await interrupted.evaluate(async () => (
          await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "state")
        ).status), "pending", "an observer must not persist a legacy failure");

        // A successful late read of the missing tag color would normally write.
        await interrupted.evaluate(async () => {
          const transaction = db.transaction("tags", "readwrite");
          transaction.objectStore("tags").put({ id: "synthetic-recovery-tag", name: "Synthetic Recovery Tag" });
          await new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error);
          });
        });
        await interrupted.close();
        const recovery = await context.newPage();
        await recovery.setViewportSize({ width: 390, height: 620 });
        await configure(recovery, "never", { stalledTags: true });
        await recovery.goto(url, { waitUntil: "domcontentloaded" });
        await recovery.locator("#memoStartupRecovery").waitFor({ state: "visible", timeout: 25000 });
        assert.equal(await recovery.locator("#editor").isVisible(), false);
        await recovery.evaluate(() => window.__resumeStartupTags());
        await recovery.waitForFunction(() => window.__startupTagReadReturned);
        assert.equal(await recovery.evaluate(() => window.__startupTagWrites || 0), 0, "a late read must not start a new tag write");
        await recovery.locator("#memoStartupRecovery input").fill("Synthetic 1");
        await recovery.locator("#memoStartupRecovery select").selectOption({ label: "Synthetic 1" });
        assert.match(await recovery.locator("#memoStartupRecovery textarea").inputValue(), /SYNTHETIC 1/);
        const draftFixture = JSON.stringify({ id: "synthetic-export-draft", body: "SYNTHETIC READONLY DRAFT", savedAt: Date.now() });
        await recovery.evaluate((draft) => localStorage.setItem("memo-nexus-current-draft", draft), draftFixture);
        const [download] = await Promise.all([
          recovery.waitForEvent("download"),
          recovery.getByRole("button", { name: /緊急JSONを書き出す/ }).click()
        ]);
        const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
        assert.equal(backup.restoreCompatibility, "NOT_VERIFIED");
        assert.equal(backup.complete, false);
        assert.equal(backup.stores.notes.length, 673);
        assert.equal(backup.statuses["local-config"], "partial_directory_handle_excluded");
        assert.equal(backup.draftRaw, draftFixture, "emergency export preserves the draft present at export time");
        // The standalone, explicitly confirmed restore must add a missing item
        // without changing the 673 existing synthetic records.
        const restorePage = await context.newPage();
        await restorePage.goto(new URL("emergency-restore.html", url).href);
        const syntheticRestore = JSON.parse(JSON.stringify(backup));
        syntheticRestore.stores.notes.push({
          id: "synthetic-emergency-restored-only", title: "Synthetic restored", body: "READONLY IMPORT CHECK",
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), tags: []
        });
        await restorePage.locator("#emergencyFile").setInputFiles({
          name: "synthetic-emergency.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(syntheticRestore))
        });
        await restorePage.getByText("形式検証OK").waitFor();
        await restorePage.locator("#restoreConfirm").check();
        await restorePage.locator("#restoreRun").click();
        await restorePage.getByText(/復元完了：追加 1 件/).waitFor();
        const preservedRecords = await recovery.evaluate(async () => startupResilience.readStore(db, "notes"));
        assert.equal(preservedRecords.length, 674);
        assert.equal(preservedRecords.find(n => n.id === "synthetic-emergency-restored-only").body, "READONLY IMPORT CHECK");
        await restorePage.close();
        await recovery.close();
        process.stdout.write(engineName + ": synthetic baseline/permission/recovery/export checks passed\n");
      } finally {
        await context.close();
        await browser.close();
      }
    }
  } finally {
    await new Promise((r) => server.close(r));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
