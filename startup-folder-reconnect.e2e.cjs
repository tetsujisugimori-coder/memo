"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

let browser, origin, server;
const legacyPending = ["notes/synthetic-exclusion.md"];
const seededState = { status: "pending", pendingChanges: true, lastSuccessAt: 1700000000000 };

before(async () => {
  server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    const file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
    try {
      const content = await fs.readFile(file);
      const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)];
      res.writeHead(200, { "Content-Type": type || "application/octet-stream", "Cache-Control": "no-store" }).end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ channel: process.env.ISSUE460_BROWSER || "msedge" });
  console.log("browser", browser.version(), process.platform, "temporary profile, localhost, OPFS directory handles");
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function addFaultControl(page, mode) {
  await page.addInitScript(({ mode }) => {
    window.fixture = { mode, permission: "granted", selection: "legacy", registrations: 0, scans: 0 };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === "local-config" && key === "directoryHandle" && fixture.mode === "unreadable") {
        throw new DOMException("Synthetic failure", "DataError");
      }
      return get.call(this, key);
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      if (this.name === "local-config" && record.key === "directoryTargets") {
        fixture.registrations++;
        if (fixture.mode === "reject" || (fixture.mode === "migration" && fixture.registrations === 1)) {
          throw new DOMException("Synthetic failure", "DataError");
        }
      }
      if (this.name === "local-config" && record.key === "state" && fixture.mode === "reject-final") {
        throw new DOMException("Synthetic failure", "DataError");
      }
      return put.call(this, record, ...args);
    };
    window.showDirectoryPicker = async () => {
      if (fixture.selection === "cancel") throw new DOMException("Synthetic cancellation", "AbortError");
      if (fixture.selection === "wait") return new Promise(resolve => { fixture.releasePicker = resolve; });
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(fixture.selection);
    };
    const permissions = FileSystemHandle.prototype;
    permissions.queryPermission = async () => fixture.permission;
    permissions.requestPermission = async () => fixture.permission;
  }, { mode });
}

async function boot(page) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
}

async function openSettings(page) {
  await page.locator("#settingsBtn").click();
  await page.locator("#settingsDialog").waitFor();
}

async function fixture(t, mode, state = seededState, writeIntent) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 950 } });
  t.after(() => context.close());
  await context.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
  const seed = await context.newPage();
  await addFaultControl(seed, "none");
  await boot(seed);
  await seed.waitForFunction(() => localSaveConfigVerified);
  await seed.evaluate(async ({ state, legacyPending, writeIntent }) => {
    const root = await navigator.storage.getDirectory();
    const legacy = await root.getDirectoryHandle("legacy", { create: true });
    await root.getDirectoryHandle("other", { create: true });
    const existing = await legacy.getFileHandle("synthetic-sentinel.bin", { create: true });
    const output = await existing.createWritable();
    await output.write(new Uint8Array([10, 40, 255]));
    await output.close();

    const tx = db.transaction(["local-config", "notes", "attachments"], "readwrite");
    const cfg = tx.objectStore("local-config");
    for (const [key, value] of Object.entries({ directoryHandle: legacy, pendingExclusions: legacyPending,
      settings: { enabled: true }, state, ...(writeIntent ? { writeIntent } : {}) })) {
      cfg.put({ key, value });
    }
    tx.objectStore("notes").put({
      id: "issue460-fixture", title: "Synthetic recovery memo", body: "Synthetic committed body",
      collectionId: "system-unclassified", createdAt: Date.now(), updatedAt: Date.now(), revision: 1, tags: []
    });
    tx.objectStore("attachments").put({
      id: "issue460-fixture-attachment", memoId: "issue460-fixture", fileName: "synthetic.pdf",
      mimeType: "application/pdf", kind: "pdf", size: 3, blob: new Blob(["PDF"], { type: "application/pdf" })
    });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  }, { state, legacyPending, writeIntent });
  await seed.close();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await addFaultControl(page, mode);
  await boot(page);
  return { page, context };
}

async function readConfig(page) {
  return page.evaluate(async () => {
    const get = key => localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, key);
    const registry = await get("directoryTargets");
    return {
      state: await get("state"), settings: await get("settings"), legacy: (await get("directoryHandle"))?.kind,
      legacyPending: await get("pendingExclusions"), intent: await get("writeIntent"),
      epoch: registry?.epoch, activeId: registry?.activeId, active: registry?.folders.find(x => x.id === registry.activeId)?.handle.name,
      exclusions: registry?.activeId && await localFs.getTargetExclusions(db, LOCAL_CONFIG_STORE_NAME, registry),
      deferredLegacy: registry?.legacyId && await get("pendingExclusions:" + registry.legacyId)
    };
  });
}

async function externalSnapshot(page) {
  return page.evaluate(async () => {
    const entries = [];
    async function walk(dir, prefix) {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "directory") {
          entries.push([prefix + name + "/"]);
          await walk(handle, prefix + name + "/");
        } else {
          const file = await handle.getFile();
          const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
          entries.push([prefix + name, file.size, file.lastModified, Array.from(new Uint8Array(digest))]);
        }
      }
    }
    await walk(await navigator.storage.getDirectory(), "");
    return entries.sort((a, b) => a[0].localeCompare(b[0]));
  });
}

async function waitStatus(page, status) {
  await page.waitForFunction(status => document.querySelector("#localSaveStatusBtn").dataset.state === status, status);
}

async function assertReadable(page) {
  const tab = page.locator("#contextMemoListTab");
  if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  await page.locator("#memoList").getByText("Synthetic recovery memo", { exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#editor").value === "Synthetic committed body");
  await page.locator("#attachmentList .attachment-card").waitFor();
  assert.equal(await page.locator("#browserSaveStatusBtn").getAttribute("data-state"), "saved");
}

async function assertNoFileWork(page, before) {
  assert.deepEqual(await externalSnapshot(page), before);
  assert.equal(await page.evaluate(() => fixture.scans), 0);
}

test("normal legacy registration migrates exclusions and keeps external bytes", async t => {
  const { page } = await fixture(t, "none");
  await waitStatus(page, "pending");
  await assertReadable(page);
  const cfg = await readConfig(page);
  assert.ok(cfg.epoch);
  assert.equal(cfg.legacy, "directory");
  assert.deepEqual(cfg.exclusions, { pending: legacyPending, committed: [] });
  assert.equal((await externalSnapshot(page)).length, 3);
});

test("migration failure keeps browsing and reconnect registers settings only", async t => {
  const { page } = await fixture(t, "migration");
  await waitStatus(page, "error");
  await assertReadable(page);
  const original = await readConfig(page);
  assert.equal(original.epoch, undefined);
  assert.equal(original.legacy, "directory");
  assert.deepEqual(original.state, seededState);
  assert.ok(await page.evaluate(() => startupJournal.entries().some(entry =>
    entry.stage === "legacyTargetRegistration" && entry.status === "error:DataError")));
  const external = await externalSnapshot(page);
  await page.evaluate(() => {
    const scan = localFs.scanMarkdownFiles;
    localFs.scanMarkdownFiles = (...args) => { fixture.scans++; return scan(...args); };
  });
  await openSettings(page);
  assert.ok(await page.locator("#saveLocalNowBtn").isDisabled());
  assert.ok(await page.locator("#rescanLocalMarkdownBtn").isDisabled());
  assert.ok(await page.locator("#restoreFromLocalBtn").isDisabled());
  await page.locator("#reconnectLocalFolderBtn").click();
  await waitStatus(page, "pending");
  await page.locator("#saveLocalNowBtn:enabled").waitFor();
  assert.deepEqual((await readConfig(page)).exclusions.pending, legacyPending);
  await assertNoFileWork(page, external);
  await page.locator("#saveLocalNowBtn").click();
  await waitStatus(page, "saved");
  assert.ok((await externalSnapshot(page)).length > external.length);
  assert.ok(await page.evaluate(() => fixture.scans > 0));
});

test("cancellation, permission denial and late transaction failure preserve the old settings", async t => {
  const { page } = await fixture(t, "migration");
  await waitStatus(page, "error");
  const original = await readConfig(page);
  const external = await externalSnapshot(page);
  await openSettings(page);

  await page.evaluate(() => { fixture.selection = "cancel"; });
  await page.locator("#selectLocalFolderBtn").click();
  await page.locator("#selectLocalFolderBtn:enabled").waitFor();
  assert.deepEqual(await readConfig(page), original);
  await waitStatus(page, "error");

  await page.evaluate(() => { fixture.selection = "legacy"; fixture.permission = "denied"; });
  await page.locator("#reconnectLocalFolderBtn").click();
  await waitStatus(page, "permission-required");
  assert.deepEqual(await readConfig(page), original);

  await page.evaluate(() => { fixture.permission = "granted"; fixture.mode = "reject"; });
  await page.locator("#reconnectLocalFolderBtn").click();
  await waitStatus(page, "error");
  assert.deepEqual(await readConfig(page), original);
  assert.ok(await page.evaluate(() => startupJournal.entries().some(entry =>
    entry.stage === "localTargetRegistration" && entry.status === "error:DataError")));

  await page.evaluate(() => { fixture.permission = "granted"; fixture.mode = "reject-final"; });
  await page.locator("#selectLocalFolderBtn").click();
  await page.waitForFunction(() => !localFolderSelectionInProgress);
  await waitStatus(page, "error");
  assert.deepEqual(await readConfig(page), original);
  assert.ok(await page.locator("#saveLocalNowBtn").isDisabled());
  assert.ok(await page.evaluate(() => startupJournal.entries().some(entry =>
    entry.stage === "localTargetState" && entry.status === "error:DataError")));
  await assertNoFileWork(page, external);
  await page.locator("#closeSettingsBtn").click();
  await assertReadable(page);
});

test("another tab changing the destination wins over an earlier pending selection", async t => {
  const { page, context } = await fixture(t, "migration");
  const peer = await context.newPage();
  await addFaultControl(peer, "migration");
  await boot(peer);
  for (const tab of [page, peer]) {
    await waitStatus(tab, "error");
    await openSettings(tab);
  }
  const external = await externalSnapshot(page);
  await page.evaluate(() => { fixture.selection = "wait"; });
  await page.locator("#selectLocalFolderBtn").click();
  await page.waitForFunction(() => fixture.releasePicker);

  await peer.evaluate(() => { fixture.selection = "other"; });
  await peer.locator("#selectLocalFolderBtn").click();
  await waitStatus(peer, "pending");
  const winner = await readConfig(peer);
  assert.equal(winner.active, "other");
  assert.deepEqual(winner.exclusions.pending, []);
  assert.deepEqual(winner.deferredLegacy.pending, legacyPending);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    fixture.releasePicker(await root.getDirectoryHandle("legacy"));
  });
  await page.waitForFunction(() => localSaveState.errorCode === "local-target-changed");
  assert.deepEqual(await readConfig(peer), winner);
  assert.ok(await page.locator("#saveLocalNowBtn").isDisabled());
  await assertNoFileWork(page, external);

  await peer.evaluate(() => { fixture.selection = "legacy"; });
  await peer.locator("#selectLocalFolderBtn").click();
  await peer.locator("#selectLocalFolderBtn:enabled").waitFor();
  const back = await readConfig(peer);
  assert.equal(back.active, "legacy");
  assert.deepEqual(back.exclusions.pending, legacyPending);
  await assertNoFileWork(peer, external);
});

test("unknown save and unreadable legacy settings block both connection controls", async t => {
  const blocked = [
    { mode: "migration", state: { ...seededState, status: "save-unknown" }, status: "save-unknown" },
    { mode: "migration", state: seededState, intent: "synthetic-intent", status: "save-unknown" },
    { mode: "unreadable", state: seededState, status: "error" }
  ];
  for (const { mode, state, intent, status } of blocked) {
    const { page } = await fixture(t, mode, state, intent);
    await waitStatus(page, status);
    await assertReadable(page);
    await openSettings(page);
    for (const selector of ["#selectLocalFolderBtn", "#reconnectLocalFolderBtn", "#saveLocalNowBtn"]) {
      assert.ok(await page.locator(selector).isDisabled());
    }
    assert.equal(await page.evaluate(() => fixture.registrations), 0);
    await page.evaluate(() => { fixture.mode = "none"; });
    const cfg = await readConfig(page);
    assert.equal(cfg.epoch, undefined);
    assert.equal(cfg.legacy, "directory");
    assert.deepEqual(cfg.state, state);
    assert.equal(cfg.intent, intent);
    assert.equal((await externalSnapshot(page)).length, 3);
  }
});

test("startup keeps the save state, settings and exclusions from one target generation", async t => {
  const { page, context } = await fixture(t, "none");
  await page.waitForFunction(() => localSaveConfigVerified);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const folders = await Promise.all(["legacy", "other"].map(async name => ({
      id: name, handle: await root.getDirectoryHandle(name)
    })));
    const tx = db.transaction(LOCAL_CONFIG_STORE_NAME, "readwrite");
    const store = tx.objectStore(LOCAL_CONFIG_STORE_NAME);
    const values = {
      directoryTargets: { activeId: "legacy", epoch: "before-peer-switch", folders },
      "pendingExclusions:legacy": { pending: ["notes/legacy.md"], committed: [] },
      "pendingExclusions:other": { pending: ["notes/other.md"], committed: [] },
      state: { status: "saved", pendingChanges: false, lastSuccessAt: 1700000000000 }
    };
    for (const [key, value] of Object.entries(values)) store.put({ key, value });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  });

  const startup = await context.newPage();
  await addFaultControl(startup, "none");
  await startup.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const result = get.call(this, key);
      if (this.name === "local-config" && key === "state" && !window.startupPeerSwitch) {
        window.startupPeerSwitch = new Promise((resolve, reject) => {
          result.addEventListener("success", () => {
            // Queue the peer's transaction at the first state read. With
            // separate reads it commits before startup loads the target.
            const tx = this.transaction.db.transaction(this.name, "readwrite");
            const store = tx.objectStore(this.name);
            const registry = get.call(store, "directoryTargets");
            registry.onsuccess = () => {
              store.put({ key: "directoryTargets", value: {
                ...registry.result.value, activeId: "other", epoch: "after-peer-switch"
              } });
              store.put({ key: "state", value: { status: "pending", pendingChanges: true, lastSuccessAt: null } });
            };
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
          }, { once: true });
        });
      }
      return result;
    };
  });
  await boot(startup);
  await startup.waitForFunction(() => localSaveConfigVerified && localSaveState.status !== "permission-checking");
  await startup.evaluate(() => startupPeerSwitch);
  assert.equal((await readConfig(startup)).epoch, "after-peer-switch");
  assert.deepEqual(await startup.evaluate(() => ({
    epoch: localSaveTargetBinding.epoch, directory: localDirectoryHandle.name,
    status: localSaveState.status, lastSuccessAt: localSaveState.lastSuccessAt, pending: [...localPendingExclusions]
  })), {
    // The transaction preserves the historical receipt, but startup has only checked permission.
    epoch: "before-peer-switch", directory: "legacy", status: "connected-unverified",
    lastSuccessAt: 1700000000000, pending: ["notes/legacy.md"]
  });
});

test("stale target writers cannot replace newer configuration or clear UNKNOWN", async t => {
  const { page, context } = await fixture(t, "none");
  await page.waitForFunction(() => localSaveConfigVerified);
  const peer = await context.newPage();
  await addFaultControl(peer, "none");
  await boot(peer);
  await peer.waitForFunction(() => localSaveConfigVerified);
  await peer.evaluate(async () => {
    fixture.selection = "other";
    assertFixture(await selectLocalSaveFolder());
    await localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "state", {
      status: "save-unknown", pendingChanges: true, errorCode: "synthetic-unknown"
    }, { binding: localSaveTargetBinding });

    function assertFixture(selected) {
      if (!selected) throw new Error("Fixture could not register the other target");
    }
  });
  const before = await readConfig(peer);
  const attempts = await page.evaluate(async () => {
    const binding = localSaveTargetBinding;
    const options = { binding };
    const config = LOCAL_CONFIG_STORE_NAME;
    const operations = [
      () => localFs.putConfig(db, config, "settings", { enabled: false }, options),
      () => localFs.putConfig(db, config, "state", { status: "saved" }, options),
      () => localFs.claimWriteIntent(db, config, "stale", binding),
      () => localFs.completeWriteIntent(db, config, "stale", binding, { status: "saved" }),
      () => localFs.appendPendingExclusion(db, config, "notes/stale.md", binding)
    ];
    return Promise.all(operations.map(async run => {
      try { await run(); return "unexpected"; }
      catch (error) { return error.code; }
    }));
  });
  assert.deepEqual(attempts, Array(5).fill("local-target-changed"));
  assert.equal(before.active, "other");
  assert.equal(before.state.status, "save-unknown");
  assert.deepEqual(await readConfig(peer), before);
});

test("completion and a new exclusion serialize to pending without releasing another owner's intent", async t => {
  const { page } = await fixture(t, "none");
  await page.waitForFunction(() => localSaveConfigVerified);
  const result = await page.evaluate(async () => {
    const config = LOCAL_CONFIG_STORE_NAME;
    const binding = localSaveTargetBinding;
    const claimed = await localFs.claimWriteIntent(db, config, "current", binding);
    const wrongOwner = await localFs.completeWriteIntent(db, config, "other", binding, { status: "saved" });
    const recorded = await localFs.completeWriteIntent(db, config, "current", binding, { status: "saved" });
    const secondClaim = await localFs.claimWriteIntent(db, config, "second", binding);
    const excluded = await localFs.appendPendingExclusion(db, config, "notes/late.md", binding);
    const second = await localFs.completeWriteIntent(db, config, "second", binding, { status: "saved" });
    const delayedScan = await localFs.putConfig(db, config, "state", { status: "saved" }, { binding });
    return { claimed, wrongOwner, recorded, secondClaim, excluded, second, delayedScan };
  });
  assert.equal(result.claimed, true);
  assert.equal(result.wrongOwner, false);
  assert.equal(result.recorded.state.status, "pending");
  assert.equal(result.secondClaim, true);
  assert.ok(result.excluded.includes("notes/late.md"));
  assert.ok(result.second.pending.includes("notes/late.md"));
  assert.equal(result.delayedScan.status, "pending");
  const final = await readConfig(page);
  assert.equal(final.state.status, "pending");
  assert.equal(final.state.pendingChanges, true);
  assert.equal(final.intent, undefined);
});

test("a write intent acquired during the picker blocks registration", async t => {
  const { page, context } = await fixture(t, "migration");
  await waitStatus(page, "error");
  const external = await externalSnapshot(page);
  await openSettings(page);
  await page.evaluate(() => { fixture.selection = "wait"; });
  await page.locator("#selectLocalFolderBtn").click();
  await page.waitForFunction(() => fixture.releasePicker);
  const peer = await context.newPage();
  await addFaultControl(peer, "migration");
  await boot(peer);
  await waitStatus(peer, "error");
  assert.equal(await peer.evaluate(() => localFs.claimWriteIntent(db, LOCAL_CONFIG_STORE_NAME, "synthetic-intent")), true);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    fixture.releasePicker(await root.getDirectoryHandle("legacy"));
  });
  await waitStatus(page, "save-unknown");
  assert.ok(await page.locator("#reconnectLocalFolderBtn").isDisabled());
  const cfg = await readConfig(peer);
  assert.equal(cfg.epoch, undefined);
  assert.equal(cfg.intent, "synthetic-intent");
  assert.deepEqual(cfg.state, seededState);
  await assertNoFileWork(page, external);
});

test("explicit save preflight protects occupied, excluded and deleted output paths", async t => {
  for (const scenario of ["unmanaged note", "excluded note", "attachment", "legacy metadata", "deleted note", "changed managed metadata"]) {
    await t.test(scenario, async t => {
      const { page } = await fixture(t, "none");
      await waitStatus(page, "pending");
      await openSettings(page);
      const initialSave = ["deleted note", "changed managed metadata"].includes(scenario);
      if (initialSave) {
        await page.locator("#saveLocalNowBtn").click();
        await waitStatus(page, "saved");
      }
      if (scenario === "changed managed metadata") {
        await page.locator("#closeSettingsBtn").click();
        await assertReadable(page);
        await page.locator("#editor").fill("外部の管理 JSON が衝突するときの未反映変更");
        await page.waitForFunction(async () => (await getStoredNotes()).some((note) =>
          note.id === "issue460-fixture" && note.body === "外部の管理 JSON が衝突するときの未反映変更"));
        await openSettings(page);
      }
      await page.evaluate(async ({ scenario, initialSave }) => {
        const opfs = await navigator.storage.getDirectory();
        const selected = await opfs.getDirectoryHandle("legacy");
        const root = await selected.getDirectoryHandle("Memo-Nexus", { create: true });
        const note = (await getAllNotes()).find((item) => item.id === "issue460-fixture");
        const sync = await localFs.readJson(root, "sync-state.json", normalizeSyncState());
        const fileName = sync.notes[note.id]?.fileName || safeStableNoteFileName(note, sanitizeWindowsName);
        const path = `notes/${fileName}`;
        if (scenario === "deleted note") {
          const notes = await root.getDirectoryHandle("notes");
          await notes.removeEntry(fileName);
        } else if (scenario === "attachment") {
          await localFs.writeFile(root, "assets/issue460-fixture-attachment.pdf", "unrelated PDF");
        } else if (scenario === "legacy metadata" || scenario === "changed managed metadata") {
          await localFs.writeFile(root, "collections.json", '[{"id":"unmanaged","name":"別のコレクション"}]\n');
        } else {
          await localFs.writeFile(root, path, "# 保存対象外の本文");
          if (scenario === "excluded note") {
            const registry = await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "directoryTargets");
            await localFs.appendPendingExclusion(db, LOCAL_CONFIG_STORE_NAME, path, registry);
          }
        }
        if (initialSave) markLocalWorkspacePending();
      }, { scenario, initialSave });
      const before = await externalSnapshot(page);
      const outcome = await page.evaluate(async () => {
        try { return { saved: await saveLocalWorkspaceNow("manual") }; }
        catch (error) { return { code: error.code }; }
      });
      assert.deepEqual(await externalSnapshot(page), before, "collision must leave every fixture file untouched");
      assert.deepEqual(outcome, { code: "local-output-conflict" });
      await waitStatus(page, "conflict");
      await page.waitForFunction(async () => !await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "writeIntent"));
      const config = await readConfig(page);
      assert.equal(config.state.errorCode, "local-output-conflict");
      assert.equal(config.state.pendingChanges, true);
    });
  }
});

test("explicit save adopts a matching legacy workspace and resaves with its attachment untouched", async t => {
  const { page } = await fixture(t, "none");
  await waitStatus(page, "pending");
  await openSettings(page);
  await page.locator("#saveLocalNowBtn").click();
  await waitStatus(page, "saved");
  const initial = await externalSnapshot(page);
  await page.evaluate(async () => {
    const selected = await (await navigator.storage.getDirectory()).getDirectoryHandle("legacy");
    const root = await localFs.resolveWorkspaceRoot(selected, false);
    const sync = await localFs.readJson(root, "sync-state.json");
    delete sync.metadataHashes;
    await localFs.writeJson(root, "sync-state.json", sync);
  });
  await page.reload();
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  await assertReadable(page);
  await page.locator("#editor").fill("日本語の更新済み本文");
  await page.waitForFunction(async () => (await getStoredNotes()).some((note) =>
    note.id === "issue460-fixture" && note.body === "日本語の更新済み本文"));
  await openSettings(page);
  const completed = page.waitForEvent("console", { predicate: (message) =>
    message.type() === "log" && message.text().startsWith("Local workspace saved") });
  await Promise.all([completed, page.locator("#saveLocalNowBtn:enabled").click()]);
  const output = await page.evaluate(async () => {
    const root = await localFs.resolveWorkspaceRoot(localDirectoryHandle, false);
    const sync = await localFs.readJson(root, "sync-state.json");
    return {
      body: parseLocalNote(await localFs.readText(root, `notes/${sync.notes["issue460-fixture"].fileName}`)).body,
      excluded: sync.excluded,
      manifestDigest: sync.metadataHashes?.["manifest.json"],
      status: localSaveState.status
    };
  });
  assert.equal(output.body.trim(), "日本語の更新済み本文");
  assert.deepEqual(output.excluded, legacyPending);
  assert.match(output.manifestDigest, /^[a-f\d]{64}$/);
  assert.equal(output.status, "saved");
  const final = await externalSnapshot(page);
  const protectedFiles = (files) => files.filter(([name]) => /(?:synthetic-sentinel\.bin|issue460-fixture-attachment\.pdf)$/.test(name));
  assert.equal(protectedFiles(initial).length, 2);
  assert.deepEqual(protectedFiles(final), protectedFiles(initial));
});

test("a partial output failure keeps the write intent and blocks retries after reload", async t => {
  const { page } = await fixture(t, "none");
  await waitStatus(page, "pending");
  await openSettings(page);
  await page.evaluate(() => {
    const original = localFs.writeFile;
    let count = 0;
    localFs.writeFile = async (...args) => {
      if (++count === 2) throw new Error("synthetic failure after the first output");
      return original(...args);
    };
  });
  await page.locator("#saveLocalNowBtn").click();
  await waitStatus(page, "save-unknown");
  const before = await externalSnapshot(page);
  const interrupted = await readConfig(page);
  assert.ok(interrupted.intent);
  assert.ok(before.some(([name]) => name.endsWith("/manifest.json")));
  await page.reload();
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  await waitStatus(page, "save-unknown");
  await openSettings(page);
  assert.ok(await page.locator("#saveLocalNowBtn").isDisabled());
  assert.equal(await page.evaluate(() => saveLocalWorkspaceNow("manual")), false);
  assert.equal((await readConfig(page)).intent, interrupted.intent);
  assert.deepEqual(await externalSnapshot(page), before);
});

test("completed writes stay saving during readback and a byte mismatch preserves the write intent", async t => {
  const { page } = await fixture(t, "none");
  await waitStatus(page, "pending");
  await openSettings(page);
  await page.evaluate(() => {
    const writeJson = localFs.writeJson;
    localFs.writeJson = async (root, name, value, guard) => {
      await writeJson(root, name, value, guard);
      if (name !== "sync-state.json") return;
      await new Promise(resolve => { fixture.releaseReadback = resolve; });
      await localFs.writeFile(root, "manifest.json", "external change after successful write");
    };
  });
  await page.locator("#saveLocalNowBtn").click();
  await page.waitForFunction(() => fixture.releaseReadback);
  await waitStatus(page, "saving");
  await page.evaluate(() => fixture.releaseReadback());
  await waitStatus(page, "save-unknown");
  assert.ok((await readConfig(page)).intent);
  assert.equal(await page.evaluate(() => localSaveState.lastSuccessAt), seededState.lastSuccessAt);
});

test("two uncommitted same-note drafts survive a reload and stay out of the saved note", async t => {
  const { page, context } = await fixture(t, "none");
  const peer = await context.newPage();
  await addFaultControl(peer, "none");
  await boot(peer);
  const noteId = "issue460-fixture";
  const bodies = ["合成原稿 A", "合成原稿 B"];
  for (const [tab, body] of [[page, bodies[0]], [peer, bodies[1]]]) {
    await tab.evaluate(({ noteId, body }) => {
      openNote(noteId);
      editor.value = body;
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      clearScheduledNoteSave(noteId);
    }, { noteId, body });
  }
  const mirrors = await page.evaluate(() => MemoNexusDraftMirror.readDraftMirrors(localStorage, DRAFT_STORAGE_KEY)
    .map(([, raw]) => JSON.parse(raw).body));
  assert.deepEqual(mirrors.sort(), bodies);
  await page.reload();
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  const recovered = await page.evaluate(async id => ({
    bodies: (await noteConflictStore.readDrafts(db, id)).map(row => row.body).sort(),
    stored: (await getStoredNoteSnapshots([id])).get(id).body,
  }), noteId);
  assert.deepEqual(recovered.bodies, bodies);
  assert.ok(!bodies.includes(recovered.stored));
});

test("a failed draft checkpoint stays visible until the note commits", async t => {
  const { page } = await fixture(t, "none");
  await assertReadable(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(DRAFT_STORAGE_KEY + ":tab:")) throw new DOMException("Synthetic quota", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    editor.value = "合成・退避失敗";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    clearScheduledNoteSave(currentId);
  });
  await page.waitForFunction(() => browserSaveStatusModel().state === "preservation-error");
  assert.match(await page.locator("#browserSaveStatusBtn").textContent(), /一時退避に失敗/);
  await page.evaluate(() => saveCurrentNote());
  await page.waitForFunction(() => browserSaveStatusModel().state === "saved");
});

test("an external delete start freezes input even if completion is delayed", async t => {
  const { page, context } = await fixture(t, "none");
  await assertReadable(page);
  const peer = await context.newPage();
  await addFaultControl(peer, "none");
  await boot(peer);
  const noteId = "issue460-fixture";
  const notify = async type => peer.evaluate(({ type, noteId }) => memoSyncChannel.postMessage({
    type: `memo-permanent-delete-${type}`, memoIds: [noteId], deletionId: "synthetic-observation", deletedAt: Date.now()
  }), { type, noteId });
  await notify("started");
  await page.waitForFunction(id => noteSaveFoundation.isTerminal(id) && editor.readOnly && titleInput.readOnly, noteId);
  await notify("aborted");
  await page.waitForFunction(id => !noteSaveFoundation.isTerminal(id) && !editor.readOnly && !titleInput.readOnly, noteId);
});
