"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    if (pathname === "/fixture") return res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Migration fixture</title>");
    const file = pathname === "/" ? "index.html" : pathname.slice(1);
    if (!/^[\w./-]+\.(html|css|js|svg|json)$/.test(file) || file.split("/").some(part => part.startsWith("."))) return res.writeHead(404).end();
    try {
      const bytes = await fs.readFile(path.join(__dirname, file));
      const type = { ".html":"text/html", ".js":"application/javascript", ".css":"text/css" }[path.extname(file)];
      res.writeHead(200, { "Content-Type": type || "application/octet-stream" }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.MIGRATION_BROWSER || "msedge", chromiumSandbox: true });
    for (const scenario of ["cancel", "intent", "unknown", "blocked-timeout", "upgrade"]) {
      const context = await browser.newContext();
      try {
        const control = await context.newPage();
        await control.goto(origin + "/fixture");
        await control.evaluate(async scenario => {
          const db = await new Promise((ok, fail) => {
            const req = indexedDB.open("memo-nexus", 7);
            req.onupgradeneeded = () => {
              const config = req.result.createObjectStore("local-config", { keyPath: "key" });
              config.put({ key:"state", value:{ status:scenario === "unknown" ? "save-unknown" : "pending" } });
              if (scenario === "intent") config.put({ key:"writeIntent", value:"fixture-owner" });
            };
            req.onsuccess = () => ok(req.result);
            req.onerror = () => fail(req.error);
          });
          window.oldConnection = db;
          db.onversionchange = () => { window.notified = true; if (scenario !== "blocked-timeout") db.close(); };
        }, scenario);
        const candidate = await context.newPage();
        candidate.on("dialog", dialog => scenario === "cancel" ? dialog.dismiss() : dialog.accept());
        await candidate.goto(origin);
        if (scenario === "upgrade") {
          await candidate.waitForFunction(() => typeof db !== "undefined" && db?.version === 8);
          const denied = await control.evaluate(async () => {
            let transactionError;
            try { oldConnection.transaction("local-config", "readwrite"); } catch (e) { transactionError = e.name; }
            const reopen = await new Promise(ok => {
              const req = indexedDB.open("memo-nexus", 7);
              req.onerror = () => ok(req.error.name);
              req.onsuccess = () => { req.result.close(); ok("unexpected-open"); };
            });
            return [transactionError, reopen];
          });
          assert.deepEqual(denied, ["InvalidStateError", "VersionError"]);
        } else {
          await candidate.waitForFunction(() => document.querySelector("#appStartupReloadBtn")?.hidden === false, null, { timeout: 25000 });
          const notified = await control.evaluate(() => Boolean(window.notified));
          assert.equal(notified, scenario !== "cancel");
          await control.evaluate(() => window.oldConnection.close());
          // A versionless open queued after release observes the final result of any abandoned upgrade.
          const observed = await control.evaluate(() => new Promise((ok, fail) => {
            const req = indexedDB.open("memo-nexus");
            req.onerror = () => fail(req.error);
            req.onsuccess = () => {
              const db = req.result, tx = db.transaction("local-config");
              const rows = tx.objectStore("local-config").getAll();
              tx.oncomplete = () => { db.close(); ok({ version:db.version, rows:rows.result }); };
            };
          }));
          assert.equal(observed.version, 7);
          assert.equal(observed.rows.find(row => row.key === "state").value.status, scenario === "unknown" ? "save-unknown" : "pending");
          assert.equal(observed.rows.some(row => row.key === "writeIntent"), scenario === "intent");
        }
        console.log(JSON.stringify({ scenario, result: "PASS", browser:browser.version() }));
      } finally { await context.close(); }
    }
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
