"use strict";
// An isolated browser context and synthetic notes are used for every case.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(process.env.MEMO_DRAFT_SOURCE || __dirname);

async function main() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const target = path.resolve(root, "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
    if (!target.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(target, (error, bytes) => {
      if (error) return res.writeHead(404).end();
      const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[path.extname(target)] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" });
      res.end(bytes);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, ...(process.env.MEMO_SYNTH_CHROME_PATH ? { executablePath: process.env.MEMO_SYNTH_CHROME_PATH } : {}) });
  try {
    for (const mode of ["clean", "same", "changed", "stale", "missing", "missing-revision", "invalid", "deleted"]) {
      const context = await browser.newContext();
      await context.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
      await context.addInitScript(() => {
        const value = sessionStorage.getItem("synthetic-next-draft");
        if (value !== null) {
          if (value === "<none>") localStorage.removeItem("memo-nexus-current-draft");
          else localStorage.setItem("memo-nexus-current-draft", value);
          sessionStorage.removeItem("synthetic-next-draft");
        }
      });
      const page = await context.newPage();
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => !document.body.classList.contains("app-starting"));
        const seed = await page.evaluate(async (kind) => {
          const original = structuredClone(notes[0]);
          const storedOriginal = await new Promise((resolve, reject) => {
            const request = db.transaction("notes", "readonly").objectStore("notes").get(original.id);
            request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
          });
          const draft = { ...original, draftSavedAt: Date.now(), conflictBase: { id: original.id, title: original.title, body: original.body, revision: original.revision } };
          if (["changed", "stale"].includes(kind)) draft.body = "synthetic edited draft";
          if (kind === "stale") draft.conflictBase.title = "synthetic stale baseline";
          if (["missing", "missing-revision", "invalid", "deleted"].includes(kind)) {
            draft.id = "synthetic-missing-note"; draft.title = "synthetic title"; draft.body = "synthetic missing draft";
            delete draft.revision;
          }
          if (kind === "missing-revision") draft.revision = 4;
          if (kind === "invalid") draft.revision = null;
          if (kind === "deleted") await new Promise((resolve, reject) => {
            const tx = db.transaction("note-tombstones", "readwrite");
            tx.objectStore("note-tombstones").put({ noteId: draft.id, deletionId: "synthetic-deletion", deletedAt: new Date().toISOString(), schemaVersion: 1 });
            tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          });
          sessionStorage.setItem("synthetic-next-draft", kind === "clean" ? "<none>" : JSON.stringify(draft));
          return { id: draft.id, originalId: original.id, originalBody: original.body, storedOriginal };
        }, mode);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => !document.body.classList.contains("app-starting") || document.querySelector("#appStartupTitle")?.textContent.includes("緊急復旧"));
        const result = await page.evaluate(async ({ id, originalId }) => {
          const tx = db.transaction("notes", "readonly"), store = tx.objectStore("notes");
          const get = key => new Promise((resolve, reject) => { const r = store.get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
          const [target, original] = await Promise.all([get(id), get(originalId)]);
          const draft = JSON.parse(localStorage.getItem("memo-nexus-current-draft") || "null");
          return { recovery: startupRecoveryActive, body: target?.body, revision: target?.revision, originalBody: original?.body, storedOriginal: original, mirrorBody: draft?.body, conflict: noteConflictStates.has(id) };
        }, seed);
        assert.equal(result.recovery, mode === "invalid", `${mode}: startup outcome`);
        if (["missing", "missing-revision"].includes(mode)) {
          assert.equal(result.body, "synthetic missing draft");
          assert.equal(result.revision, mode === "missing" ? 0 : 4);
          assert.equal(result.originalBody, seed.originalBody);
        }
        if (mode === "changed") assert.equal(result.body, "synthetic edited draft");
        if (mode === "stale") { assert.equal(result.body, seed.originalBody); assert.equal(result.mirrorBody, "synthetic edited draft"); assert.equal(result.conflict, true); }
        if (mode === "invalid") { assert.equal(result.body, undefined); assert.equal(result.originalBody, seed.originalBody); assert.equal(result.mirrorBody, "synthetic missing draft"); }
        if (mode === "deleted") { assert.equal(result.body, undefined); assert.equal(result.originalBody, seed.originalBody); }
        if (["missing", "missing-revision", "invalid", "deleted", "stale"].includes(mode)) assert.deepEqual(result.storedOriginal, seed.storedOriginal, `${mode}: existing stored note`);
        if (["clean", "same"].includes(mode)) assert.equal(result.body, seed.originalBody);
        if (["missing", "missing-revision"].includes(mode)) {
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => !document.body.classList.contains("app-starting"));
          const saved = await page.evaluate(async id => {
            const request = db.transaction("notes", "readonly").objectStore("notes").get(id);
            return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
          }, seed.id);
          assert.equal(saved.body, "synthetic missing draft", `${mode}: reload readback`);
          assert.equal(saved.revision, mode === "missing" ? 0 : 4);
        }
        console.log(`PASS ${mode}`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
