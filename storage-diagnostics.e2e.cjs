"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const playwright = require("playwright");

const engine = process.env.MEMO_NEXUS_E2E_BROWSER || "chromium";
const files = new Set(["storage-diagnostics.html", "storage-diagnostics.js", "markdown-bundle-utils.js",
  "backup-bundle-utils.js", "markdown-fence-utils.js", "export-utils.js", "figure-metadata-utils.js", "attachment-utils.js"]);

async function run() {
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, "http://localhost").pathname.slice(1);
    if (!files.has(name)) return res.writeHead(404).end();
    res.setHeader("Content-Type", name.endsWith(".html") ? "text/html" : "application/javascript");
    res.end(await fs.readFile(path.join(__dirname, name)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright[engine].launch({ executablePath: process.env.MEMO_NEXUS_BROWSER_EXECUTABLE || undefined });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${origin}/storage-diagnostics.html`);
    const observed = async () => {
      await page.locator("#inspect-storage").click();
      await page.locator("#inspect-storage").waitFor({ state: "visible" });
      await page.waitForFunction(() => !document.querySelector("#inspect-storage").disabled);
      return JSON.parse(await page.locator("#diagnostic-result").textContent()).storage;
    };
    const create = (version) => page.evaluate((v) => new Promise((resolve, reject) => {
      const request = indexedDB.open("memo-nexus", v);
      request.onupgradeneeded = () => {
        for (const name of ["notes", "collections", "tags", "attachments", "note-tombstones", "note-conflicts", "local-config"]) {
          const store = request.result.createObjectStore(name, { keyPath: name === "local-config" ? "key" : "id" });
          if (name === "notes") store.add({ id: "sample", title: "PRIVATE_TITLE", body: "PRIVATE_BODY", deletedAt: 1 });
          if (name === "local-config") store.add({ key: "state", value: { status: "save-unknown", pendingChanges: true, path: "PRIVATE_PATH" } });
        }
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    }), version);
    const remove = () => page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("memo-nexus");
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    }));
    assert.equal((await observed()).reason, "DATABASE_MISSING");
    assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);
    await create(6);
    assert.equal((await observed()).reason, "SCHEMA_VERSION_MISMATCH");
    assert.equal((await page.evaluate(() => indexedDB.databases()))[0].version, 6);
    await remove();
    await create(7);

    const snapshot = () => page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("memo-nexus");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const result = await new Promise((resolve) => {
        const names = [...db.objectStoreNames];
        const tx = db.transaction(names, "readonly");
        const records = {};
        for (const name of names) {
          const request = tx.objectStore(name).getAll();
          request.onsuccess = () => { records[name] = request.result; };
        }
        tx.oncomplete = () => resolve(records);
      });
      const version = db.version;
      db.close();
      return { result, version, local: { ...localStorage }, session: { ...sessionStorage },
        serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length };
    });
    const baseline = await snapshot();
    await page.evaluate(() => {
      window.writeCalls = [];
      const methods = [
        [IDBObjectStore.prototype, ["put", "add", "delete", "clear"]],
        [IDBDatabase.prototype, ["createObjectStore", "deleteObjectStore"]],
        [Storage.prototype, ["setItem", "removeItem", "clear"]],
        [ServiceWorkerContainer.prototype, ["register"]]
      ];
      if (window.FileSystemFileHandle) methods.push([FileSystemFileHandle.prototype, ["createWritable"]]);
      if (window.FileSystemHandle) methods.push([FileSystemHandle.prototype, ["requestPermission"]]);
      for (const [prototype, names] of methods) {
        for (const name of names) {
          const original = prototype[name];
          if (typeof original !== "function") continue;
          prototype[name] = function (...args) {
            window.writeCalls.push(name);
            return original.apply(this, args);
          };
        }
      }
    });
    const result = await observed();
    assert.equal(result.status, "OBSERVED");
    assert.equal(result.counts.notes, 1);
    assert.equal(result.counts.trash, 1);
    assert.equal(result.save.pending, true);
    assert.equal(result.save.outcome, "UNKNOWN");
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    assert.deepEqual(await snapshot(), baseline);
    assert.deepEqual(await page.evaluate(() => window.writeCalls), []);
    const download = page.waitForEvent("download");
    await page.locator("#download-diagnostics").click();
    assert.equal((await download).suggestedFilename(), "memo-nexus-storage-diagnostics.json");
    assert.deepEqual(await snapshot(), baseline);
    assert.deepEqual(await page.evaluate(() => window.writeCalls), []);
    await page.evaluate(() => { localStorage.setItem("observer-control", "1"); localStorage.removeItem("observer-control"); });
    assert.deepEqual(await snapshot(), baseline, "故障対照も最終状態は同じ");
    assert.deepEqual(await page.evaluate(() => window.writeCalls), ["setItem", "removeItem"]);
    assert.deepEqual(errors, []);
    console.log(`H7 Chromium/WebKit diagnostic controls PASS: ${engine} ${browser.version()}`);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
