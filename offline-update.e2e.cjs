"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const { chromium, webkit } = require("playwright-offline");
const { createServer, openApp, saved } = require("./note-conflict-test-support.cjs");

const engine = process.argv[2] || "chromium";
const trial = "/__memo_daily_trial__/";
const hash = (data) => createHash("sha256").update(data).digest("hex");

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "MemoOfflineUpdate-"));
  const originals = createServer(__dirname, { dailyTrial: true }).listeners("request")[0];
  const [manifestSource, appSource, workerSource, htmlSource] = await Promise.all(
    ["offline-shell-manifest.js", "app.js", "offline-worker.js", "index.html"].map((file) => fs.readFile(path.join(__dirname, file), "utf8")),
  );
  const self = {};
  runInNewContext(manifestSource, { self });
  const original = self.MEMO_OFFLINE_SHELL;
  let release;
  let originAvailable = true;
  const server = http.createServer((req, res) => {
    if (!originAvailable) return res.destroy();
    const name = new URL(req.url, "http://127.0.0.1").pathname.slice(trial.length);
    if (!release) return originals(req, res);
    const send = (type, body) => res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
    if (name === "offline-worker.js") return send("application/javascript", release.worker);
    if (name === "offline-shell-manifest.js") {
      return send("application/javascript", "self.MEMO_OFFLINE_SHELL = " + JSON.stringify(release.manifest) + ";");
    }
    if (name === "" || name === "index.html") return send("text/html; charset=utf-8", release.html);
    if (name === "app.js") {
      if (release.fault === "disconnect") return res.destroy();
      if (release.fault === "missing") return res.writeHead(404).end();
      if (release.fault === "hash") return send("application/javascript", release.app + "\r\n");
      if (release.fault === "mime") return send("text/plain", release.app);
      return send("application/javascript", release.app);
    }
    return originals(req, res);
  });
  const setRelease = (sequence, fault) => {
    const asset = Object.keys(original.files).find((name) => name.startsWith("app.js?"));
    const nextAsset = "app.js?v=0.5.0-" + (900 + sequence);
    const app = appSource + "\n// Offline update control " + sequence + "\n";
    const html = htmlSource.replace(asset, nextAsset);
    const files = { ...original.files };
    delete files[asset];
    files[nextAsset] = hash(app);
    files["index.html"] = hash(html);
    const revision = hash(String(sequence) + JSON.stringify(files));
    const quota = fault === "quota"
      ? 'if (new URL(url).pathname.endsWith("/app.js")) throw new DOMException("offline update control", "QuotaExceededError");\n'
      : "";
    const worker = workerSource.replace("await cache.put(url, response);", quota + "await cache.put(url, response);") +
      "\n// Update " + sequence + "\n";
    release = { manifest: { revision, files }, app, html, worker, fault };
    return revision;
  };
  const cases = [];
  let browser;
  async function launch() {
    return (engine === "webkit" ? webkit : chromium).launchPersistentContext(profile, {
      headless: true, ...(engine === "edge" ? { channel: "msedge", chromiumSandbox: true } : {}),
    });
  }
  const active = (page) => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = ({ data }) => { channel.port1.close(); resolve(data); };
      registration.active.postMessage("verify-offline-shell", [channel.port2]);
    });
  });
  const update = (page) => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const tried = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No Service Worker update")), 10000);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        const changed = () => {
          if (!["installed", "redundant", "activated"].includes(worker.state)) return;
          clearTimeout(timer);
          worker.removeEventListener("statechange", changed);
          resolve(worker.state);
        };
        worker.addEventListener("statechange", changed);
        changed();
      }, { once: true });
    });
    await registration.update();
    return tried;
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port + trial;
    browser = await launch();
    let page = browser.pages()[0];
    await openApp(page, url);
    await page.locator("#settingsBtn").click();
    await page.locator("#prepareOfflineBtn").click();
    await page.waitForFunction(() => document.querySelector("#offlinePreparationStatus").dataset.ready === "true");
    assert.deepEqual(await active(page), { ready: true, revision: original.revision });

    for (const [index, fault] of ["disconnect", "missing", "hash", "mime", "quota"].entries()) {
      setRelease(index + 1, fault);
      assert.equal(await update(page), "redundant", fault);
      assert.deepEqual(await active(page), { ready: true, revision: original.revision });
      cases.push(fault + " rejected; preceding release still verified");
    }

    const revision = setRelease(6);
    await browser.setOffline(true);
    const noteId = await page.evaluate(() => currentId);
    const edited = "Edited in the old offline release";
    await page.keyboard.press("Escape");
    await page.locator("#editor").fill(edited);
    await saved(page, noteId, edited);
    await browser.setOffline(false);
    assert.equal(await update(page), "installed");
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting));
    const sibling = await browser.newPage();
    await openApp(sibling, url);
    assert.deepEqual(await active(sibling), { ready: true, revision: original.revision });
    await saved(sibling, noteId, edited);
    cases.push("new release waits while old clients remain and offline edits survive");
    await browser.close();
    originAvailable = false;
    browser = await launch();
    page = browser.pages()[0];
    await openApp(page, url);
    assert.deepEqual(await active(page), { ready: true, revision });
    await saved(page, noteId, edited);
    const cacheCount = await page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("memo-nexus-offline:")).length);
    assert.ok(cacheCount >= 2);
    cases.push("restart with origin unavailable activates the complete new release and retains the old cache and saved note");

    originAvailable = true;
    const originOnly = await browser.newPage();
    await originOnly.goto(new URL("../../offline-update-test", url).href);
    await page.close();
    await originOnly.evaluate(async () => {
      const request = indexedDB.open("memo-nexus-daily-trial-initial", 9);
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
    });
    await originOnly.goto(url);
    await originOnly.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("新しい版のMemo-Nexusが必要"));
    assert.equal(await originOnly.evaluate(() => Boolean(db)), false);
    cases.push("newer database schema stops the older app before opening the database");

    const report = JSON.stringify({ engine, status: "PASS", quota: "injected Cache Storage QuotaExceededError", cases });
    console.log(report);
    if (process.env.MEMO_DAILY_EVIDENCE) {
      await fs.writeFile(path.join(process.env.MEMO_DAILY_EVIDENCE, "offline-update-report.json"), report + "\n", { flag: "wx" });
    }
  } finally {
    if (browser) await browser.close();
    server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
