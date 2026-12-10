"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { chromium, webkit } = require("playwright");
const { createServer, openApp, saved } = require("./note-conflict-test-support.cjs");
const { codecFrom, commit } = require("./research/memo-ah-complete-recovery/detached-commit.cjs");

const engine = process.argv[2] || "edge";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sourceSha = "cff5082e58e86d724f5afdd4a0c19acc9cb65d482902d332dea649b9a0f28a9c";
const server = createServer(__dirname, { dailyTrial: true });
const contexts = [];

async function createPortableControl(root) {
  const codec = await codecFrom(__dirname);
  const state = codec.emptyState();
  const when = 1700000000000;
  state.collections = Array.from({ length: 32 }, (_, i) => ({ id: `daily-c-${i}`, name: `Collection ${i}`,
    parentId: i % 4 ? `daily-c-${i - 1}` : null }));
  state.tags = Array.from({ length: 11 }, (_, i) => ({ id: `daily-t-${i}`, name: `Tag ${i}`, color: "#123456" }));
  state.notes = Array.from({ length: 659 }, (_, i) => ({ id: `daily-n-${i}`, title: `Synthetic ${i}`, body: `Body ${i}`,
    tags: [`daily-t-${i % 11}`], collectionId: `daily-c-${i % 32}`, revision: 3, createdAt: when, updatedAt: when + i,
    ...(i >= 592 ? { deletedAt: when + i } : {}) }));
  state.attachments = Array.from({ length: 77 }, (_, i) => ({ id: `daily-a-${i}`, memoId: `daily-n-${i}`, fileName: `資料-${i}.bin`,
    mimeType: "application/octet-stream", size: 3, blob: new Blob([Uint8Array.of(i, 1, 3)], { type: "application/octet-stream" }) }));
  state["note-tombstones"] = [{ noteId: "daily-deleted", deletionId: "daily-delete", deletedAt: when, schemaVersion: 1 }];
  const coverage = { stores: true, soleClient: true, draftsStable: true, settingsStable: true, externalSettled: true, ownerQuiescent: true };
  const source = Buffer.from(await (await codec.encode(state, coverage, "daily-ci-control")).arrayBuffer());
  const archiveDir = await fs.mkdtemp(path.join(root, "archive-"));
  const ledgerDir = await fs.mkdtemp(path.join(root, "ledger-"));
  await commit({ archiveDir, ledgerDir, codec, bytes: source, sequence: 1, initialize: true });
  const fixture = path.join(root, "daily-ci-control.mnbackup");
  await fs.writeFile(fixture, source, { flag: "wx" });
  return { source, fixture, receipt: path.join(ledgerDir, "commit-0000000000000001.json") };
}

async function main() {
  const trialRoot = await fs.mkdtemp(path.join(os.tmpdir(), "MemoDailyUse-"));
  const fixed = Boolean(process.env.MEMO_DAILY_FIXTURE);
  const { fixture, receipt, source } = fixed
    ? { fixture: process.env.MEMO_DAILY_FIXTURE, receipt: process.env.MEMO_DAILY_RECEIPT,
      source: await fs.readFile(process.env.MEMO_DAILY_FIXTURE) }
    : await createPortableControl(trialRoot);
  if (fixed) assert.equal(hash(source), sourceSha);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const root = `http://127.0.0.1:${port}`;
  const trial = root + "/__memo_daily_trial__/";
  const output = process.env.MEMO_DAILY_EVIDENCE;
  const cases = [];
  const measurements = [];

  async function launch(name, offline = false) {
    const context = await (engine === "webkit" ? webkit : chromium).launchPersistentContext(path.join(trialRoot, name), {
      headless: true, offline,
      ...(engine === "edge" ? { channel: "msedge", chromiumSandbox: true } : {}),
    });
    contexts.push(context);
    return context;
  }

  async function compare(page, existing) {
    const bytes = [...source];
    const comparison = await page.evaluate(async ({ bytes, existing }) => {
      const trial = globalThis.MemoNexusDailyTrial;
      const codec = await import("./archive.js");
      const reference = await codec.decode(new Blob([new Uint8Array(bytes)]));
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open(trial.workingName());
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const state = Object.fromEntries(await Promise.all(codec.stores.map((store) => new Promise((resolve, reject) => {
          const tx = database.transaction(store);
          const request = tx.objectStore(store).getAll();
          tx.oncomplete = () => resolve([store, request.result]);
          tx.onabort = () => reject(tx.error);
        }))));
        const counts = {};
        for (const name of codec.stores) {
          const entries = state[name];
          const key = name === "note-tombstones" ? "noteId" : "id";
          const stored = new Map(entries.map((row) => [row[key], row]));
          const expected = reference.state[name];
          if (entries.length !== expected.length + (existing ? existing[name] || 0 : 0)) throw new Error("count: " + name);
          counts[name] = entries.length;
          for (const row of expected) {
            const actual = stored.get(row[key]);
            if (name !== "attachments") {
              if (!codec.same(actual, row)) throw new Error("row: " + name);
              continue;
            }
            const { blob, ...meta } = row;
            const { blob: saved, ...savedMeta } = actual;
            const [a, b] = await Promise.all([blob.arrayBuffer(), saved.arrayBuffer()]);
            if (!codec.same(meta, savedMeta) || blob.type !== saved.type || a.byteLength !== b.byteLength ||
                !new Uint8Array(a).every((value, i) => value === new Uint8Array(b)[i])) throw new Error("attachment bytes");
          }
        }
        counts.trash = state.notes.filter((row) => row.deletedAt != null).length;
        return counts;
      } finally { database.close(); }
    }, { bytes, existing });
    assert.equal(comparison.attachments, 77 + (existing?.attachments || 0));
    assert.equal(comparison.trash, 67);
    return comparison;
  }

  async function restoreToIsolation(page) {
    await page.goto(trial + "backup-workspace/index.html");
    await page.locator("#recovery-check-bundle").setInputFiles(fixture);
    await page.locator("#recovery-check-receipt").setInputFiles(receipt);
    await page.locator("#recovery-check-hash").fill(hash(await fs.readFile(receipt)));
    await page.locator("#recovery-check-minimum").fill("1");
    await page.locator("#recovery-check-run").click();
    await page.locator("#prepare-recovery").click();
    await page.locator("#checkpoint").click();
    await page.locator("#confirm").click();
    await page.waitForFunction(() => document.querySelector("#status").textContent.includes("復元完了"));
    await page.locator("#daily-trial-link a").click();
  }

  async function prepare(page) {
    await page.locator("#prepare").click();
    await page.waitForFunction(() => !document.querySelector("#prepare").disabled);
    assert.match(await page.locator("#state").innerText(), /読戻しが一致/);
  }

  async function apply(page, message) {
    await page.locator("#approve").check();
    await page.locator("#apply").click();
    await page.waitForFunction((message) => document.querySelector("#state").textContent.includes(message), message);
  }

  if (source) {
    const empty = await launch("empty");
    let page = empty.pages()[0];
    const start = performance.now();
    await restoreToIsolation(page);
    measurements.push({ phase: "fixed fixture through isolated UI", ms: Math.round(performance.now() - start) });
    await prepare(page);
    const applyStart = performance.now();
    await apply(page, "反映と読戻しが完了");
    measurements.push({ phase: "659-note trial cutover and readback", ms: Math.round(performance.now() - applyStart) });
    cases.push({ empty: await compare(page) });
    if (output) {
      await page.screenshot({ path: path.join(output, "trial-desktop.png"), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(output, "trial-mobile-width.png"), fullPage: true, animations: "disabled" });
    }
    await empty.close();
    const restarted = await launch("empty");
    page = restarted.pages()[0];
    await page.goto(trial + "backup-workspace/trial.html");
    cases.push({ restart: await compare(page) });
    await openApp(page, trial);
    assert.equal(await page.locator("#dailyUseTrialNotice").isVisible(), true);
    await restarted.close();

    let full = await launch("existing");
    page = full.pages()[0];
    await openApp(page, trial);
    const existing = await page.evaluate(async () => {
      const tx = db.transaction(["notes", "collections", "attachments", "note-tombstones", "local-config"], "readwrite");
      const note = { id: "old-editor-synthetic", title: "Old trial note", body: "Preserve existing content", tags: [],
        revision: 2, createdAt: 1700010000000, updatedAt: 1700010001000, collectionId: "old-trial-collection" };
      tx.objectStore("notes").add(note);
      tx.objectStore("collections").add({ id: note.collectionId, name: "Old collection", parentId: null });
      tx.objectStore("attachments").add({ id: "old-trial-asset", memoId: note.id, fileName: "old.bin",
        mimeType: "application/octet-stream", size: 3, blob: new Blob([new Uint8Array([9, 4, 7])], { type: "application/octet-stream" }) });
      tx.objectStore("note-tombstones").add({ noteId: "old-trial-deleted", deletionId: "old-trial-deletion", deletedAt: 1700010002000, schemaVersion: 1 });
      tx.objectStore("local-config").put({ key: "daily-trial-test-device-data", value: "old bank only" });
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      const counts = Object.fromEntries(await Promise.all(["notes", "collections", "attachments", "note-tombstones"].map((name) => new Promise((resolve, reject) => {
        const request = db.transaction(name).objectStore(name).count();
        request.onsuccess = () => resolve([name, request.result]);
        request.onerror = () => reject(request.error);
      }))));
      return counts;
    });
    await restoreToIsolation(page);
    await prepare(page);
    const competitor = await full.newPage();
    await competitor.goto(trial + "backup-workspace/trial.html");
    await competitor.evaluate(() => MemoNexusSnapshotLock.join());
    await apply(page, "他のタブを閉じて");
    await competitor.close();
    cases.push("other tab holding the normal editor prevents cutover");
    await full.close();
    full = await launch("existing");
    page = full.pages()[0];
    await page.goto(trial + "backup-workspace/trial.html");
    await prepare(page);
    await page.evaluate(() => {
      const key = "memo-nexus-theme";
      localStorage.setItem(key, localStorage.getItem(key) === "dark" ? "light" : "dark");
    });
    await apply(page, "変わりました");
    assert.equal(await page.locator("#apply").isDisabled(), true);
    cases.push("stale settings checkpoint and duplicate approval refused");
    await page.evaluate(() => {
      const trial = MemoNexusDailyTrial;
      localStorage.setItem(trial.draftKey(trial.workingName()), JSON.stringify({
        id: "old-editor-synthetic", title: "Old trial note", body: "Synthetic unsaved edit",
      }));
    });
    await prepare(page);
    await page.evaluate(async () => {
      const { openWorkspace } = await import("./storage.js");
      const workspace = await openWorkspace();
      const tx = workspace.transaction("checkpoints", "readwrite");
      const entries = tx.objectStore("checkpoints").openCursor();
      entries.onsuccess = () => {
        const cursor = entries.result;
        if (!cursor) return;
        if (cursor.key.startsWith("daily-trial-")) cursor.update(new Uint8Array([1, 2]).buffer);
        cursor.continue();
      };
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      workspace.close();
    });
    await apply(page, "退避が一致しません");
    cases.push("corrupted checkpoint refused");
    await prepare(page);
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        write.call(this, key, value);
        if (key === MemoNexusDailyTrial.pointerKey && JSON.parse(value).pending) {
          Storage.prototype.setItem = write;
          const open = indexedDB.open.bind(indexedDB);
          indexedDB.open = (...args) => {
            indexedDB.open = open;
            throw new Error("simulated readback outage");
          };
        }
      };
    });
    await apply(page, "SAVE_UNKNOWN");
    await page.reload();
    assert.equal(await page.locator("#pending").isVisible(), true);
    await page.locator("#restore").click();
    await page.waitForFunction(() => document.querySelector("#state").textContent.includes("旧試験DBへ戻しました"));
    cases.push("simulated post-cutover readback outage stops restart and permits verified rollback");
    await prepare(page);
    await apply(page, "反映と読戻しが完了");
    const merged = await compare(page, existing);
    const preservation = await page.evaluate(async () => {
      const request = indexedDB.open(MemoNexusDailyTrial.workingName());
      const db = await new Promise((ok, no) => { request.onsuccess = () => ok(request.result); request.onerror = () => no(request.error); });
      try {
        const tx = db.transaction(["local-config", "attachments", "note-tombstones"]);
        const meta = tx.objectStore("local-config").get("trial-recovery-v1");
        const config = tx.objectStore("local-config").get("daily-trial-test-device-data");
        const asset = tx.objectStore("attachments").get("old-trial-asset");
        const tombstone = tx.objectStore("note-tombstones").get("old-trial-deleted");
        await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); });
        return { draft: meta.result.value.drafts.some((row) => row.body === "Synthetic unsaved edit"),
          configCarried: Boolean(config.result), bytes: [...new Uint8Array(await asset.result.blob.arrayBuffer())],
          tombstone: tombstone.result.deletionId };
      } finally { db.close(); }
    });
    assert.deepEqual(preservation, { draft: true, configCarried: false, bytes: [9, 4, 7], tombstone: "old-trial-deletion" });
    cases.push({ merged, preservation });
    const nextBackup = await page.evaluate(async () => {
      const { readSource } = await import("./storage.js");
      const { decode } = await import("./archive.js");
      const saved = await readSource(true, async () => true);
      const { state } = await decode(saved.file);
      return { kind: saved.kind, draft: state.drafts.some((row) => row.body === "Synthetic unsaved edit") };
    });
    assert.deepEqual(nextBackup, { kind: "complete", draft: true });
    cases.push("next complete backup includes the retained trial manuscript");
    const noMetadata = await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      const open = indexedDB.open(trial.workingName());
      const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
      try {
        const tx = db.transaction("local-config", "readwrite");
        tx.objectStore("local-config").delete(trial.recoveryMetadataKey);
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      } finally { db.close(); }
      const { readSource } = await import("./storage.js");
      try { await readSource(true, async () => true); }
      catch (error) { return error.message; }
      return null;
    });
    assert.match(noMetadata, /保管記録がなく、完全バックアップを作成できません/);
    cases.push("missing retained manuscript metadata prevents complete backup");
    const missing = await page.evaluate(() => {
      const trial = MemoNexusDailyTrial;
      const bank = "memo-nexus-daily-trial-" + crypto.randomUUID();
      localStorage.setItem(trial.pointerKey, JSON.stringify({ bank }));
      return bank;
    });
    await page.goto(trial);
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("試験DBが見つかりません"));
    assert.equal(await page.evaluate(async (name) => (await indexedDB.databases()).some((entry) => entry.name === name), missing), false);
    cases.push("missing committed trial database stops startup without creating an empty database");
    await page.evaluate(() => localStorage.removeItem(MemoNexusDailyTrial.pointerKey));
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("切替記録が見つかりません"));
    cases.push("missing cutover record cannot silently choose the original trial database");
    await page.addInitScript(() => {
      const list = indexedDB.databases.bind(indexedDB);
      indexedDB.databases = async () => (await list()).filter(({ name }) =>
        !name?.startsWith("memo-nexus-daily-trial-") || name === "memo-nexus-daily-trial-initial");
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("切替記録が見つかりません"));
    cases.push("durable staging witness stops fallback when pointer and staged banks are missing");
    await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      const open = indexedDB.open(trial.isolationName);
      const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
      try {
        const tx = db.transaction("control", "readwrite");
        tx.objectStore("control").delete(trial.stagingWitness);
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      } finally { db.close(); }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("切替記録が見つかりません"));
    cases.push("legacy trial checkpoints are recognized after combined loss even without the new witness");
    await full.close();
  }

  const firstOffline = await launch("offline-unprepared", true);
  const unprepared = firstOffline.pages()[0];
  await assert.rejects(unprepared.goto(trial), engine === "webkit"
    ? /network|offline|load request|WebKit encountered an internal error/i
    : /INTERNET_DISCONNECTED|network|offline/i);
  assert.equal(await unprepared.locator("#editor").count(), 0);
  await firstOffline.close();
  cases.push("initial offline visit without cached assets does not open the app");

  const warm = await launch("offline");
  let app = warm.pages()[0];
  await openApp(app, trial);
  await app.locator("#settingsBtn").click();
  await app.locator("#prepareOfflineBtn").click();
  await app.waitForFunction(() => document.querySelector("#offlinePreparationStatus").dataset.ready === "true");
  await warm.close();
  await new Promise((resolve) => server.close(resolve));
  const withoutServer = await launch("offline");
  try {
    await openApp(withoutServer.pages()[0], trial);
    cases.push("prepared profile opened after exit while the application server was stopped");
  } catch (error) {
    console.log(JSON.stringify({ engine, stage: "prepared cold startup with server stopped", status: "FAIL", message: error.message, otherCases: cases }));
    throw error;
  } finally {
    await withoutServer.close();
    await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  }
  const cold = await launch("offline", true);
  app = cold.pages()[0];
  const offlineStart = performance.now();
  try { await openApp(app, trial); }
  catch (error) {
    console.log(JSON.stringify({ engine, stage: "prepared cold startup with browser offline emulation", status: "FAIL", message: error.message, otherCases: cases }));
    throw error;
  }
  measurements.push({ phase: "prepared offline fresh process startup", ms: Math.round(performance.now() - offlineStart) });
  const noteId = await app.evaluate(() => currentId);
  await app.locator("#editor").fill("Offline edit made by the synthetic qualification");
  await saved(app, noteId, "Offline edit made by the synthetic qualification");
  await cold.close();
  const offlineAgain = await launch("offline", true);
  app = offlineAgain.pages()[0];
  await openApp(app, trial);
  assert.equal(await app.locator("#editor").inputValue(), "Offline edit made by the synthetic qualification");
  await offlineAgain.setOffline(false);
  await app.reload();
  await saved(app, noteId, "Offline edit made by the synthetic qualification");
  cases.push("prepared offline cold launch, ordinary editor autosave, offline restart, reconnection retained bytes");
  await app.evaluate(async () => {
    const cacheName = (await caches.keys()).find((name) => name.startsWith("memo-nexus-offline:"));
    const cache = await caches.open(cacheName);
    const entry = (await cache.keys()).find(({ url }) => /\/app\.js\?/.test(url));
    await cache.put(entry, new Response("/* corrupted cache */"));
  });
  await offlineAgain.setOffline(true);
  const degraded = await app.reload();
  assert.equal(degraded.status(), 503);
  await offlineAgain.setOffline(false);
  await openApp(app, trial);
  await saved(app, noteId, "Offline edit made by the synthetic qualification");
  cases.push("corrupt shell fails closed offline and exact online repair retains IndexedDB");
  await app.evaluate(async () => {
    const name = (await caches.keys()).find((name) => name.startsWith("memo-nexus-offline:"));
    const cache = await caches.open(name);
    const entry = (await cache.keys()).find(({ url }) => /\/app\.js\?/.test(url));
    const valid = await (await cache.match(entry)).text();
    await cache.put(entry, new Response(valid, { headers: { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" } }));
  });
  await offlineAgain.setOffline(true);
  assert.equal((await app.reload()).status(), 503);
  await offlineAgain.setOffline(false);
  await openApp(app, trial);
  await saved(app, noteId, "Offline edit made by the synthetic qualification");
  cases.push("wrong MIME with matching bytes fails closed and recovery retains saved content");
  const summary = { engine, fixture: { kind: fixed ? "fixed CG" : "generated CI control", sha256: hash(source) }, status: "PASS", cases, measurements };
  console.log(JSON.stringify(summary));
  if (output) await fs.writeFile(path.join(output, "daily-use-report.json"), JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const context of contexts.reverse()) await context.close().catch(() => {});
  server.close();
});
