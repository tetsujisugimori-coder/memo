"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { chromium, webkit } = require("playwright-offline");
const { createServer, openApp, appReady, saved } = require("./note-conflict-test-support.cjs");
const { codecFrom, commit } = require("./research/memo-ah-complete-recovery/detached-commit.cjs");

const engine = process.argv[2] || "edge";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sourceSha = "cff5082e58e86d724f5afdd4a0c19acc9cb65d482902d332dea649b9a0f28a9c";
const server = createServer(__dirname, { dailyTrial: true });
const contexts = [];
const faultStages = [
  ["before-plan", "const source = await isolationSource();", "prepare", "ready"],
  ["after-plan", "return plan;", "prepare", "ready"],
  ["before-checkpoint", "const copy = await verifiedCheckpoint(id,", "prepare", "ready"],
  ["after-checkpoint", 'const bank = "memo-nexus-daily-trial-"', "prepare", "ready"],
  ["before-new-db", "const db = await openBank(name, true);", "prepare", "ready"],
  ["during-new-db-write", "tx.objectStore(store).add(row);", "prepare", "ready", "after-write"],
  ["after-preflight-read", "const known = new Set(prior.state.notes", "prepare", "ready"],
  ["before-idb-commit", 'control.put({ generation, raw }, trial.switchHead);', "commit", "ready", "abort"],
  ["after-idb-commit", "if (localStorage.getItem(trial.pointerKey) !== expected.raw)", "commit", "held"],
  ["before-local-publish", "localStorage.setItem(trial.pointerKey, raw);", "commit", "held"],
  ["after-local-publish", "return { pointer, generation, raw };", "commit", "pending"],
  ["before-confirm-read", "if ((await snapshot(bank)).digest !== pending.digest)", "commit", "pending"],
  ["before-final-commit", "await publishReference(trial, reference, { bank, previous: pending.previous,", "commit", "pending"],
  ["after-final-commit", "await confirmPointer(trial, published);", "commit", "ready", "after"],
];
function withFault(source, [id, target, , , placement]) {
  assert.equal(source.split(target).length, 2, "Exact single injection point: " + id);
  const mark = "globalThis.trialFault(" + JSON.stringify(id) + ");";
  if (placement === "abort") return source.replace(target, "{ " + mark + " tx.abort(); }");
  if (placement === "after-write") return source.replace(target, "{ " + target + " " + mark + " }");
  if (placement === "after") return source.replace(target, target + mark);
  return source.replace(target, mark + target);
}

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
      const { pointer } = await trial.requireReference();
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open(trial.workingName(pointer));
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

  async function crashBrowser(browser, page) {
    const session = await browser.newCDPSession(page);
    const stopped = browser.waitForEvent("close", { timeout: 15000 });
    const requested = session.send("Browser.crash").catch((error) => {
      if (!/closed|crash/i.test(error.message)) throw error;
    });
    await Promise.race([stopped, requested.then(() => stopped)]);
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
    const older = await page.evaluate(() => localStorage.getItem(MemoNexusDailyTrial.pointerKey));
    await prepare(page);
    await apply(page, "反映と読戻しが完了");
    const original = await page.evaluate(() => localStorage.getItem(MemoNexusDailyTrial.pointerKey));
    assert.ok(JSON.parse(original).generation > JSON.parse(older).generation);
    await page.evaluate((raw) => localStorage.setItem(MemoNexusDailyTrial.pointerKey, raw), older);
    await page.goto(trial);
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("隔離履歴と一致しません"));
    assert.equal(await page.locator("#appStartupGuard").isVisible(), true);
    assert.equal(await page.evaluate(() => Boolean(db)), false);
    cases.push("a previously committed pointer with both banks present stops ordinary editor startup");
    const rescueLink = page.locator("#appStartupTrialRescue a");
    assert.equal(await rescueLink.isVisible(), true);
    const before = await page.evaluate(async () => ({
      dbs: (await indexedDB.databases()).map(({ name, version }) => [name, version]).sort(),
      local: { ...localStorage }, caches: (await caches.keys()).sort(),
    }));
    await restarted.addInitScript(() => {
      if (!location.pathname.endsWith("/trial-rescue.html")) return;
      globalThis.rescueForbiddenAttempts = [];
      const forbid = (owner, name) => {
        owner[name] = function () {
          rescueForbiddenAttempts.push(name);
          throw new Error("Rescue attempted " + name);
        };
      };
      forbid(IDBFactory.prototype, "deleteDatabase");
      for (const name of ["setItem", "removeItem", "clear"]) forbid(Storage.prototype, name);
      forbid(CacheStorage.prototype, "open");
      forbid(CacheStorage.prototype, "delete");
      const transact = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (stores, mode, options) {
        if (mode !== "readonly") {
          rescueForbiddenAttempts.push("transaction:" + mode);
          throw new Error("Rescue requires an explicit readonly transaction");
        }
        return transact.call(this, stores, mode, options);
      };
    });
    await rescueLink.click();
    await page.locator("#scan").click();
    await page.waitForFunction(() => document.querySelector("#inventory-result").textContent.includes("正本は未確定"));
    const expectedBank = JSON.parse(original).bank;
    await page.locator("#bank").selectOption(expectedBank);
    await page.locator("#inspect").click();
    await page.waitForFunction(() => document.querySelector("#bank-result").textContent.includes("添付 77 件"));
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#save-bank").click()]);
    const extracted = JSON.parse(await fs.readFile(await download.path(), "utf8"));
    assert.equal(extracted.format, "memo-nexus-emergency-extract-v1");
    assert.equal(extracted.restoreAllowed, false);
    assert.equal(extracted.sourceReference, null);
    assert.ok(extracted.records.notes.length >= 659);
    assert.equal(extracted.records.attachments.length, 77);
    for (const row of extracted.records.attachments) {
      const bytes = Buffer.from(row.data, "base64");
      assert.equal(bytes.length, row.size);
      assert.equal(hash(bytes), row.sha256);
    }
    assert.ok(extracted.records["note-tombstones"].length);
    assert.equal(await page.locator("#save-anchor").isDisabled(), true);
    assert.deepEqual(await page.evaluate(async () => ({
      dbs: (await indexedDB.databases()).map(({ name, version }) => [name, version]).sort(),
      local: { ...localStorage }, caches: (await caches.keys()).sort(),
    })), before);
    assert.deepEqual(await page.evaluate(() => rescueForbiddenAttempts), []);
    if (output) {
      await page.screenshot({ path: path.join(output, "rescue-desktop.png"), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(output, "rescue-mobile-width.png"), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    cases.push("blocked startup opened independent rescue; original banks, storage, caches and attachment bytes unchanged");

    const partial = await page.evaluate(async ({ bank, size }) => {
      const original = Blob.prototype.arrayBuffer;
      let injected = false;
      Blob.prototype.arrayBuffer = function () {
        if (!injected && this.size === size) {
          injected = true;
          return Promise.reject(new Error("synthetic attachment read failure"));
        }
        return original.call(this);
      };
      try {
        const rescue = await import("./trial-rescue.js");
        const state = await rescue.inspectBank(bank);
        const payload = JSON.parse(await (await rescue.exportRescue(state)).text());
        return { scope: payload.scope, issues: payload.issues, notes: payload.records.notes.length,
          attachments: payload.records.attachments.length, attempts: rescueForbiddenAttempts };
      } finally {
        Blob.prototype.arrayBuffer = original;
      }
    }, { bank: expectedBank, size: extracted.records.attachments[0].size });
    assert.equal(partial.scope, "partial");
    assert.equal(partial.notes, extracted.records.notes.length);
    assert.equal(partial.attachments, extracted.records.attachments.length - 1);
    assert.ok(partial.issues.some((message) => message.includes("原バイトを取得できない添付")));
    assert.deepEqual(partial.attempts, []);
    cases.push("attachment read fault yields partial export retaining readable memos and never writing to the source");

    await page.goto(trial + "backup-workspace/trial.html");
    await page.waitForFunction(() => document.querySelector("#state").textContent.includes("隔離履歴と一致しません"));
    assert.equal(await page.locator("#prepare").isDisabled(), true);
    await assert.rejects(page.evaluate(async () => {
      const { readSource } = await import("./storage.js");
      return readSource(true, async () => true);
    }), /隔離履歴と一致しません/);
    cases.push("stale pointer also blocks recovery preparation and ordinary full backup");
    await page.evaluate(() => {
      const { pointerKey, initialName } = MemoNexusDailyTrial;
      localStorage.setItem(pointerKey, JSON.stringify({ bank: initialName }));
    });
    await assert.rejects(page.evaluate(() => MemoNexusDailyTrial.requireReference()), /切替記録/);
    await page.evaluate((raw) => localStorage.setItem(MemoNexusDailyTrial.pointerKey, raw), original);
    cases.push("syntactically valid rollback to the original bank was refused");
    await page.evaluate(() => localStorage.setItem(MemoNexusDailyTrial.pointerKey, "{"));
    await assert.rejects(page.evaluate(() => MemoNexusDailyTrial.requireReference()), /切替記録を読めません/);
    await page.evaluate((raw) => localStorage.setItem(MemoNexusDailyTrial.pointerKey, raw), original);
    cases.push("malformed pointer is refused without modifying the validated head");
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
    await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      const { pointer } = await trial.requireReference();
      localStorage.setItem(trial.draftKey(trial.workingName(pointer)), JSON.stringify({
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
      const trial = MemoNexusDailyTrial;
      const request = indexedDB.open(trial.workingName((await trial.requireReference()).pointer));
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
      const open = indexedDB.open(trial.workingName((await trial.requireReference()).pointer));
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
    const missing = await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      const { pointer } = await trial.requireReference();
      if (pointer.bank === trial.initialName) throw new Error("Expected an isolated staged bank");
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(pointer.bank);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Synthetic bank is in use"));
      });
      return pointer.bank;
    });
    await page.goto(trial);
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("試験DBが見つかりません"));
    assert.equal(await page.evaluate(async (name) => (await indexedDB.databases()).some((entry) => entry.name === name), missing), false);
    cases.push("missing committed trial database stops startup without creating an empty database");
    await page.evaluate(() => localStorage.removeItem(MemoNexusDailyTrial.pointerKey));
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("切替記録が見つかりません"));
    cases.push("missing cutover record cannot silently choose the original trial database");

    await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      for (const { name } of await indexedDB.databases()) {
        if (!trial.validBank(name) || name === trial.initialName) continue;
        await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = resolve;
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error("Synthetic staged bank is in use"));
        });
      }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("切替記録が見つかりません"));
    cases.push("durable switch record stops fallback when pointer and staged banks are missing");
    await page.evaluate(async () => {
      const trial = MemoNexusDailyTrial;
      const open = indexedDB.open(trial.isolationName);
      const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
      try {
        const tx = db.transaction("control", "readwrite");
        tx.objectStore("control").delete(trial.stagingWitness);
        tx.objectStore("control").delete(trial.switchHead);
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      } finally { db.close(); }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("最新の試験DBの切替記録を確認できません"));
    cases.push("legacy trial checkpoints are recognized after combined loss even without witnesses");
    await full.close();
  }

  if (engine === "chromium" || engine === "edge") {
    console.log("Forced exit control: prepare isolated cutover");
    let isolated = await launch("forced-cutover-exit");
    let page = isolated.pages()[0];
    await restoreToIsolation(page);
    await prepare(page);
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      const { pointerKey } = MemoNexusDailyTrial;
      Storage.prototype.setItem = function (key, raw) {
        write.call(this, key, raw);
        const next = key === pointerKey && JSON.parse(raw);
        if (!next?.pending) return;
        const open = indexedDB.open.bind(indexedDB);
        // Stop before the first readback. The confirmed history and pointer writes are real.
        indexedDB.open = (name, ...args) => {
          if (name !== next.bank) return open(name, ...args);
          console.info("memo-control: pending pointer committed, readback paused");
          return {};
        };
      };
    });
    const paused = page.waitForEvent("console", {
      predicate: (event) => event.text().includes("readback paused"), timeout: 15000,
    });
    await page.locator("#approve").check();
    await page.locator("#apply").click();
    await paused;
    console.log("Forced exit control: pending record is published");
    await crashBrowser(isolated, page);
    console.log("Forced exit control: dedicated browser exited");
    isolated = await launch("forced-cutover-exit");
    page = isolated.pages()[0];
    await page.goto(trial);
    const message = await page.waitForFunction(() => {
      const status = document.querySelector("#appStartupMessage").textContent;
      return /SAVE_UNKNOWN|隔離履歴と一致しません|切替記録が見つかりません/.test(status) && status;
    });
    console.log("Forced exit control: restart held the working DB");
    assert.equal(await page.evaluate(() => Boolean(db)), false);
    if ((await message.jsonValue()).includes("SAVE_UNKNOWN")) {
      await page.goto(trial + "backup-workspace/trial.html");
      await page.locator("#verify").click();
      await page.waitForFunction(() => document.querySelector("#state").textContent.includes("読み戻して確定しました"));
      await compare(page);
      cases.push("actual isolated browser crash after pending cutover: startup held, explicit readback verified all recovered bytes");
    } else {
      const bankCount = await page.evaluate(async () => (await indexedDB.databases()).filter(({ name }) => MemoNexusDailyTrial.validBank(name)).length);
      assert.equal(bankCount, 2);
      cases.push("actual isolated browser crash after pending cutover: startup held with unmatched records and both banks retained");
    }
    await isolated.close();
  }

  const interrupted = await launch("pointer-quota-control");
  const interruptedPage = interrupted.pages()[0];
  await restoreToIsolation(interruptedPage);
  await prepare(interruptedPage);
  await interruptedPage.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, raw) {
      if (key === MemoNexusDailyTrial.pointerKey && JSON.parse(raw).pending) {
        throw new DOMException("Synthetic pointer storage quota", "QuotaExceededError");
      }
      write.call(this, key, raw);
    };
  });
  await apply(interruptedPage, "SAVE_UNKNOWN");
  await interrupted.close();
  const inspected = await launch("pointer-quota-control");
  const inspectedPage = inspected.pages()[0];
  await inspectedPage.goto(trial);
  await inspectedPage.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("隔離履歴と一致しません"));
  assert.equal(await inspectedPage.evaluate(() => Boolean(db)), false);
  assert.equal(await inspectedPage.evaluate(async () => (await indexedDB.databases()).filter(({ name }) => MemoNexusDailyTrial.validBank(name)).length), 2);
  cases.push("injected pointer storage quota after durable history: restart held and both banks retained");
  await inspected.close();

  if (process.env.MEMO_DAILY_FAULT_MATRIX === "1") {
    const originalStorage = await fs.readFile(path.join(__dirname, "backup-workspace/trial-storage.js"), "utf8");
    for (const entry of faultStages) {
      const [name, , phase, expected, placement] = entry;
      const context = await launch("stage-" + name);
      const page = context.pages()[0];
      try {
        await restoreToIsolation(page);
        await prepare(page);
        await apply(page, "反映と読戻しが完了");
        const prior = await page.evaluate(async () => {
          const { pointer } = await MemoNexusDailyTrial.requireReference();
          const { inspectBank } = await import("./trial-rescue.js");
          const snapshot = await inspectBank(pointer.bank);
          return { pointer, contentSha256: snapshot.contentSha256 };
        });
        assert.ok(prior.contentSha256, name);
        await page.route("**/backup-workspace/trial-storage.js", async (route) =>
          route.fulfill({ contentType: "application/javascript", body: withFault(originalStorage, entry) }));
        await page.reload();
        await page.evaluate(() => { globalThis.trialFault = () => {}; });
        if (phase === "commit") await prepare(page);
        await page.evaluate(({ placement }) => {
          globalThis.trialFault = () => {
            globalThis.trialFaultHit = true;
            if (placement === "abort") return;
            throw new Error("Injected JS fault");
          };
        }, { placement });
        if (phase === "commit") await apply(page, "SAVE_UNKNOWN");
        else {
          await page.locator("#prepare").click();
          await page.waitForFunction(() => document.querySelector("#state").textContent.includes("Injected JS fault"));
        }
        assert.equal(await page.evaluate(() => globalThis.trialFaultHit), true);
        await page.unroute("**/backup-workspace/trial-storage.js");
        await page.goto(trial + "backup-workspace/trial-rescue.html");
        const observed = await page.evaluate(async (oldName) => {
          const { inspectBank, inventory } = await import("./trial-rescue.js");
          const priorState = await inspectBank(oldName);
          const scan = await inventory();
          let outcome = "held";
          try {
            const ref = await MemoNexusDailyTrial.requireReference();
            outcome = ref.pointer.pending ? "pending" : "ready";
          } catch {}
          return { outcome, oldContentSha256: priorState.contentSha256,
            oldNotes: priorState.state.notes.length, oldAttachments: priorState.state.attachments.length,
            oldTombstones: priorState.state["note-tombstones"].length, checkpoints: scan.checkpoints?.length };
        }, prior.pointer.bank);
        assert.equal(observed.outcome, expected, name);
        assert.equal(observed.oldContentSha256, prior.contentSha256, name);
        assert.ok(observed.oldNotes >= 659 && observed.oldAttachments === 77 && observed.oldTombstones >= 1, name);
        assert.ok(observed.checkpoints >= 1, name);
        cases.push({ injection: name, fault: placement === "abort" ? "IDB transaction abort" : "JavaScript exception", ...observed });
      } catch (error) {
        console.error(JSON.stringify({ stage: name, error: error.message, recorded: cases }));
        throw error;
      } finally {
        await context.close();
      }
    }
  }

  for (const incompatible of [7, 9]) {
    const isolated = await launch("incompatible-format-" + incompatible);
    const page = isolated.pages()[0];
    await page.goto(trial + "backup-workspace/trial-rescue.html");
    await page.evaluate(async (version) => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(MemoNexusDailyTrial.initialName, version);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("notes", { keyPath: "id" })
            .put({ id: "unchanged", title: "synthetic", body: "original" });
          const config = request.result.createObjectStore("local-config", { keyPath: "key" });
          const handle = { kind: "directory" };
          const activeId = version === 7 ? "current" : null;
          config.put({ key: "directoryTargets", value: { activeId, epoch: "fixture", folders: [{ id: "current", handle }] } });
          if (version === 9) config.put({ key: "directoryHandle", value: handle });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => { request.result.close(); resolve(); };
      });
    }, incompatible);
    await page.goto(trial);
    await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("互換性がありません"));
    assert.equal(await page.evaluate(() => Boolean(db)), false);
    await page.locator("#appStartupTrialRescue a").click();
    const observed = await page.evaluate(async () => {
      const { inspectBank } = await import("./trial-rescue.js");
      const snapshot = await inspectBank(MemoNexusDailyTrial.initialName);
      return { version: snapshot.source.version, body: snapshot.state.notes[0].body, completeness: snapshot.completeness,
        folderConnection: snapshot.folderConnection };
    });
    assert.deepEqual(observed, { version: incompatible, body: "original", completeness: "partial",
      folderConnection: incompatible === 7 ? "recorded-unverified" : "unrecorded" });
    cases.push({ format: incompatible, normalStart: "blocked", rescue: "readonly partial", original: "retained" });
    await isolated.close();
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
  await appReady(app);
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

if (require.main === module) {
  main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
    for (const context of contexts.reverse()) await context.close().catch(() => {});
    server.close();
  });
}
module.exports = { createPortableControl };
