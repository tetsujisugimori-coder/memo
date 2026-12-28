"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const playwright = require("playwright");

const stamp = "2026-01-01T00:00:00.000Z";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lqsAAAAASUVORK5CYII=";
const engine = process.env.MEMO_NEXUS_E2E_BROWSER || "chromium";

async function run() {
  const area = await fs.mkdtemp(path.join(path.resolve(process.argv[2]), `roundtrip-${engine}-`));
  const server = http.createServer(async (req, res) => {
    try {
      const file = path.resolve(__dirname, "." + new URL(req.url, "http://127.0.0.1").pathname.replace(/\/$/, "/index.html"));
      if (req.method !== "GET" || !file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
      const content = await fs.readFile(file);
      const type = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" }[path.extname(file)];
      res.writeHead(200, { "Content-Type": (type || "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:; frame-src 'none'; worker-src 'none'" });
      res.end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const contexts = [];
  async function open(profile) {
    const options = { headless: true, acceptDownloads: true, serviceWorkers: "block", timeout: 20000 };
    if (engine === "edge") {
      options.channel = "msedge";
      options.chromiumSandbox = true;
      options.args = ["--disable-sync", "--disable-background-networking", "--disable-quic",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"];
    }
    const browser = engine === "edge" ? playwright.chromium : playwright[engine];
    const context = await browser.launchPersistentContext(path.join(area, profile), options);
    contexts.push(context);
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    try { await page.locator("#appStartupGuard").waitFor({ state: "hidden" }); }
    catch (error) {
      console.error("Startup:", await page.locator("#appStartupGuard").innerText());
      throw error;
    }
    return { context, page };
  }

  async function snapshot(page) {
    return page.evaluate(async () => {
      const transaction = db.transaction(["notes", "attachments", "collections", "tags"], "readonly");
      const names = ["notes", "attachments", "collections", "tags"];
      const read = names.map(name => new Promise((resolve, reject) => {
        const request = transaction.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = reject;
      }));
      const [notes, attachments, collections, tags] = await Promise.all(read);
      const assets = await Promise.all(attachments.map(async item => {
        const hash = await crypto.subtle.digest("SHA-256", await item.blob.arrayBuffer());
        return [item.id, item.memoId, item.fileName, item.mimeType, item.blob.type, item.kind,
          item.blob.size, [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, "0")).join("")];
      }));
      return { notes: notes.filter(note => note.id.startsWith("synthetic-note-")).map(note => [note.id, note.body, note.collectionId, note.tags, note.deletedAt]),
        otherNotes: notes.filter(note => !note.id.startsWith("synthetic-note-")).map(note => note.id),
        attachments: assets, collections: collections.filter(col => col.id.startsWith("fixture-col-")).map(col => [col.id, col.parentId]),
        tags: tags.map(tag => tag.id) };
    });
  }

  try {
    const { page: producer } = await open("producer");
    await producer.evaluate(async ({ stamp, png }) => {
      const tx = db.transaction(["notes", "attachments", "collections", "tags"], "readwrite");
      const notes = tx.objectStore("notes");
      notes.clear();
      const formats = [
        ["png", "image/png", "image", Uint8Array.from(atob(png), c => c.charCodeAt(0))],
        ["jpg", "image/jpeg", "image", Uint8Array.of(255, 216, 255, 217)],
        ["webp", "image/webp", "image", new TextEncoder().encode("RIFFxxxxWEBP")],
        ["gif", "image/gif", "image", new TextEncoder().encode("GIF89a")],
        ["pdf", "application/pdf", "pdf", new TextEncoder().encode("%PDF-1.4 synthetic")],
        ["txt", "text/plain", "file", new TextEncoder().encode("synthetic attachment")]
      ];
      for (let n = 0; n < 26; n++) tx.objectStore("collections").put({ id: `fixture-col-${n}`, name: `Fixture ${n}`,
        parentId: n === 0 ? null : "fixture-col-0", sortOrder: n, createdAt: stamp, updatedAt: stamp });
      for (let n = 0; n < 11; n++) tx.objectStore("tags").put({ id: `fixture-tag-${n}`, name: `Fixture Tag ${n}`, color: "#2468ac", createdAt: stamp, updatedAt: stamp });
      for (let n = 0; n < 659; n++) {
        const id = `synthetic-note-${n}`;
        const body = `Synthetic content ${n}` + (n < 77 ? `\n\n![Fixture](attachment://fixture-asset-${n})` : "");
        notes.add({ id, title: `Synthetic ${n}`, body, revision: 1, tags: [`fixture-tag-${n % 11}`], collectionId: `fixture-col-${n % 26}`,
          createdAt: stamp, updatedAt: stamp, bodyUpdatedAt: stamp, deletedAt: n >= 592 ? stamp : null });
        if (n < 77) {
          const [extension, mimeType, kind, bytes] = formats[n % formats.length];
          tx.objectStore("attachments").add({ id: `fixture-asset-${n}`, memoId: id, fileName: `Fixture ${n}.${extension}`,
            kind, mimeType, blob: new Blob([bytes], { type: mimeType }), size: bytes.length });
        }
      }
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    }, { stamp, png });
    const expected = await snapshot(producer);
    assert.equal(expected.notes.length, 659);
    const exported = producer.waitForEvent("download");
    await producer.locator("#settingsBackupBtn").evaluate(button => button.click());
    const archivePath = path.join(area, "synthetic-export.zip");
    await (await exported).saveAs(archivePath);
    await contexts[0].close();

    const first = await open("receiver");
    const before = await snapshot(first.page);
    await first.page.locator("#importMarkdownZipInput").setInputFiles(archivePath);
    await first.page.locator("#backupPreviewDialog").waitFor({ state: "visible" });
    assert.deepEqual(await snapshot(first.page), before);
    await first.page.locator("#confirmBackupPreviewBtn").click();
    await first.page.locator("#backupPreviewStatus").getByText(/取り込みが完了しました/).waitFor({ timeout: 60000 });
    const compare = async page => {
      const restored = await snapshot(page);
      assert.deepEqual(restored.notes, expected.notes);
      assert.deepEqual(restored.attachments, expected.attachments);
      assert.deepEqual(restored.collections, expected.collections);
      assert.deepEqual(restored.tags, expected.tags);
      assert.deepEqual(restored.otherNotes, before.otherNotes);
    };
    await compare(first.page);
    await first.page.locator("#cancelBackupPreviewBtn").click();
    const archive = await fs.readFile(archivePath);
    const corrupted = Buffer.from(archive);
    const firstBodyOffset = 30 + corrupted.readUInt16LE(26) + corrupted.readUInt16LE(28);
    corrupted[firstBodyOffset] ^= 1;
    const brokenArchives = [["crc.zip", corrupted], ["truncated.zip", archive.subarray(0, -5)]];
    const rebuilt = await first.page.evaluate(async data => {
      const entries = parseStoredZipEntries(Uint8Array.from(data));
      const source = entries.map(entry => ({ name: entry.name, content: entry.data }));
      const variants = [
        source.filter(file => !file.name.startsWith("assets/") || !file.name.includes("fixture-asset-0.")),
        source.map(file => file.name === "manifest.json" ? { ...file, content: "{" } : file),
        [...source, source[0]],
        [...source, { name: "../invalid.md", content: "fixture" }]
      ];
      return Promise.all(variants.map(async files => Array.from(new Uint8Array(await (await makeZip(files)).arrayBuffer()))));
    }, Array.from(archive));
    ["missing-asset.zip", "manifest.zip", "duplicate.zip", "path.zip"].forEach((name, index) => {
      brokenArchives.push([name, Buffer.from(rebuilt[index])]);
    });
    const stableBeforeFaults = await snapshot(first.page);
    for (const [name, buffer] of brokenArchives) {
      await first.page.locator("#backupImportStatus").evaluate(node => { node.textContent = ""; });
      await first.page.locator("#importMarkdownZipInput").setInputFiles({ name, mimeType: "application/zip", buffer });
      await first.page.waitForFunction(() => /取り込みに失敗/.test(document.querySelector("#backupImportStatus").textContent));
      assert.equal(await first.page.locator("#backupPreviewDialog").isVisible(), false, name);
      assert.deepEqual(await snapshot(first.page), stableBeforeFaults, name);
    }
    await first.context.close();
    const restarted = await open("receiver");
    await compare(restarted.page);
    const resaved = restarted.page.waitForEvent("download");
    await restarted.page.locator("#settingsBackupBtn").evaluate(button => button.click());
    await (await resaved).saveAs(path.join(area, "synthetic-reexport.zip"));
    await compare(restarted.page);
    console.log(JSON.stringify({ engine, notes: 659, mimeAndBytes: 77, collections: 26, tags: 11,
      trash: 67, formats: 6, rejectedWithoutWrite: brokenArchives.map(([name]) => name), previewReadOnly: true, sameIds: true, profiles: 2, restart: true, reexport: true }));
  } finally {
    await Promise.allSettled(contexts.map(context => context.close()));
    server.closeAllConnections();
    server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
