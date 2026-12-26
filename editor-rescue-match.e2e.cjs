"use strict";
// Isolated Edge profile and synthetic input only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const root = __dirname;
function storedZipFiles(buffer) {
  const files = new Map();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(buffer.readUInt16LE(offset + 8), 0);
    const size = buffer.readUInt32LE(offset + 18), nameSize = buffer.readUInt16LE(offset + 26), extraSize = buffer.readUInt16LE(offset + 28);
    const start = offset + 30 + nameSize + extraSize;
    files.set(buffer.subarray(offset + 30, offset + 30 + nameSize).toString(), buffer.subarray(start, start + size));
    offset = start + size;
  }
  return files;
}
const server = http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const filename = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!filename.startsWith(root + path.sep)) return response.writeHead(403).end();
  fs.readFile(filename, (error, data) => {
    if (error) return response.writeHead(404).end();
    const type = filename.endsWith(".html") ? "text/html" : filename.endsWith(".css") ? "text/css" : "application/javascript";
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    response.end(data);
  });
});
(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let context;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "memo491-synthetic-edge-"));
  try {
    context = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: true, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => typeof currentNote === "function" && typeof db !== "undefined" && db);
    await page.evaluate(async () => {
      const item = await createNote("Synthetic", "synthetic body", { id: "synthetic-rescue", revision: 1 });
      openNote(item.id);
    });
    const state = async expected => page.waitForFunction(expected => document.querySelector("#editorRescueStatus").dataset.state === expected, expected);
    const select = async data => page.locator("#editorRescueVerifyInput").setInputFiles({ name: "synthetic.txt", mimeType: "text/plain", buffer: data });
    const requestText = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#editorRescueTextBtn").click()]);
      await state("requested");
      return fs.readFileSync(await download.path());
    };
    await page.locator("#browserSaveStatusBtn").click();
    await page.evaluate(() => { window.__originalUUID = crypto.randomUUID; crypto.randomUUID = undefined; });
    await page.locator("#editorRescueTextBtn").click();
    await state("error");
    await page.evaluate(() => { crypto.randomUUID = window.__originalUUID; });
    const text = await requestText();
    assert.equal(text.toString(), "synthetic body");
    assert.match(await page.locator("#editorRescueStatus").innerText(), /保存完了は未確認/);
    await select(text); await state("verified");
    await select(Buffer.from("short")); await state("mismatch");
    await select(Buffer.alloc(text.length, 120)); await state("mismatch");
    const [emptyZip] = await Promise.all([page.waitForEvent("download"), page.locator("#editorRescueZipBtn").click()]);
    await state("requested");
    await select(fs.readFileSync(await emptyZip.path())); await state("verified");
    await requestText();
    await page.evaluate(() => { const input = document.querySelector("#editorRescueVerifyInput"); input.dispatchEvent(new Event("cancel")); });
    await state("unknown");
    await page.evaluate(async () => {
      const bad = { size: editorRescueReceipt.size, arrayBuffer: async () => { throw new Error("synthetic read failure"); } };
      await verifyEditorRescueFile({ currentTarget: { files: [bad], value: "" } });
    });
    await state("unknown");
    assert.match(await page.locator("#editorRescueStatus").innerText(), /読み取れません/);
    await page.evaluate(() => {
      window.__originalDigest = editorRescueSha256;
      editorRescueSha256 = blob => new Promise(resolve => { window.__releaseDigest = async () => resolve(await window.__originalDigest(blob)); });
      void verifyEditorRescueFile({ currentTarget: { files: [new Blob(["synthetic body"])], value: "" } });
    });
    await state("processing");
    await page.evaluate(() => { editorRescueFileCheck++; setEditorRescueStatus("unknown", "選択取消"); window.__releaseDigest(); });
    await page.waitForTimeout(100);
    await state("unknown");
    await page.evaluate(() => {
      editorRescueSha256 = blob => { editorRescueSha256 = window.__originalDigest; return new Promise(resolve => { window.__releaseDigest = async () => resolve(await window.__originalDigest(blob)); }); };
      void verifyEditorRescueFile({ currentTarget: { files: [new Blob(["synthetic body"])], value: "" } });
    });
    await state("processing");
    await requestText();
    await page.evaluate(() => window.__releaseDigest());
    await page.waitForTimeout(100);
    await state("requested");
    const attachment = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    await page.locator("#attachmentInput").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: attachment });
    await page.waitForFunction(() => currentAttachments.length === 1 && !pendingAttachmentAdditions.has(currentId));
    await page.evaluate(() => {
      window.__capturedRevision = currentNote().revision;
      editorRescueSha256 = blob => { editorRescueSha256 = window.__originalDigest; return new Promise(resolve => { window.__releaseDigest = async () => resolve(await window.__originalDigest(blob)); }); };
    });
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#editorRescueZipBtn").click();
    await state("processing");
    await page.evaluate(() => { currentNote().revision = 99; currentNote().tags.push("later"); window.__releaseDigest(); });
    const zip = await downloadPromise;
    await state("requested");
    const zipBytes = fs.readFileSync(await zip.path());
    const zipFiles = storedZipFiles(zipBytes);
    assert.equal(zipFiles.get("body.txt").toString(), "synthetic body");
    assert.deepEqual(zipFiles.get("assets/1"), attachment);
    const manifest = JSON.parse(zipFiles.get("rescue.json").toString());
    assert.equal(manifest.note.editorRevision, await page.evaluate(() => window.__capturedRevision));
    assert.deepEqual(manifest.note.tags, []);
    await select(zipBytes); await state("verified");
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#editorRescueStatus")?.dataset.state === "unknown");
    assert.equal(await page.locator("#editorRescueVerifyBtn").isDisabled(), true);
    await context.close();
    context = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: true, acceptDownloads: true });
    const restarted = await context.newPage();
    await restarted.goto(`http://127.0.0.1:${server.address().port}/`);
    await restarted.waitForFunction(() => typeof db !== "undefined" && db && typeof getStoredNotes === "function");
    assert.equal(await restarted.evaluate(async () => (await getStoredNotes()).some(note => note.id === "synthetic-rescue")), true);
    assert.equal(await restarted.locator("#editorRescueVerifyBtn").isDisabled(), true);
    assert.equal(await restarted.locator("#editorRescueStatus").getAttribute("data-state"), "unknown");
    console.log("PASS: synthetic text/ZIP, size and content mismatch, read error, cancellation, stale async result and reload");
  } finally {
    if (context) await context.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
