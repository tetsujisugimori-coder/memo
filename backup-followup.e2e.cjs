"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const {createHash} = require("node:crypto");
const playwright = require("playwright");

const stamp = "2026-01-01T00:00:00.000Z";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lqsAAAAASUVORK5CYII=";
const engine = process.env.MEMO_NEXUS_E2E_BROWSER || "chromium";

async function run() {
  const area = await fs.mkdtemp(path.join(path.resolve(process.argv[2]), `roundtrip-${engine}-`));
  const profiles = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "mn-transfer-"));
  const server = http.createServer(async (req, res) => {
    try {
      const file = path.resolve(__dirname, "." + new URL(req.url, "http://127.0.0.1").pathname.replace(/\/$/, "/index.html"));
      if (req.method !== "GET" || !file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
      const content = await fs.readFile(file);
      const type = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" }[path.extname(file)];
      res.writeHead(200, { "Content-Type": (type || "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:; frame-src 'none'; worker-src 'self'" });
      res.end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const contexts = [];
  const workspace = origin + "/backup-workspace/index.html";
  async function open(profile, url = origin) {
    const options = { headless: true, acceptDownloads: true };
    if (engine === "edge") {
      options.channel = "msedge";
      options.chromiumSandbox = true;
      options.args = ["--disable-sync", "--disable-background-networking", "--disable-quic",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"];
    }
    const browser = engine === "edge" ? playwright.chromium : playwright[engine];
    const context = await browser.launchPersistentContext(path.join(profiles, profile), options);
    contexts.push(context);
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (url === workspace) return { context, page };
    try { await page.locator("#appStartupGuard").waitFor({ state: "hidden" }); }
    catch (error) {
      console.error("Startup:", await page.locator("#appStartupGuard").innerText());
      throw error;
    }
    return { context, page };
  }

  async function snapshot(page, isolated = false) {
    return page.evaluate(async isolated => {
      const names = ["notes", "attachments", "collections", "tags"];
      let records;
      if (isolated) {
        const api = await import("./storage.js");
        const handle = await api.openWorkspace();
        try {
          const {state} = await api.inspectAndConfirm(handle);
          records = names.map(name => state[name]);
        } finally { handle.close(); }
      } else {
        const transaction = db.transaction(names, "readonly");
        records = await Promise.all(names.map(name => new Promise((resolve, reject) => {
          const request = transaction.objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result); request.onerror = reject;
        })));
      }
      const [notes, attachments, collections, tags] = records;
      const assets = await Promise.all(attachments.map(async item => {
        const hash = await crypto.subtle.digest("SHA-256", await item.blob.arrayBuffer());
        return [item.id, item.memoId, item.fileName, item.mimeType, item.blob.type, item.kind,
          item.blob.size, [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, "0")).join("")];
      }));
      return { notes: notes.filter(note => note.id.startsWith("synthetic-note-")).map(note => [note.id, note.body, note.collectionId, note.tags, note.deletedAt]),
        otherNotes: notes.filter(note => !note.id.startsWith("synthetic-note-")).map(note => note.id),
        attachments: assets, collections: collections.filter(col => col.id.startsWith("fixture-col-")).map(col => [col.id, col.parentId]),
        tags: tags.map(tag => tag.id) };
    }, isolated);
  }

  async function legacyRestore() {
    const { page, context } = await open("legacy");
    const seed = await page.evaluate(async () => {
      const tx = db.transaction(["notes", "note-tombstones"], "readwrite");
      tx.objectStore("notes").add({ id: "legacy-671", body: "saved", title: "existing", tags: [], revision: 1 });
      tx.objectStore("note-tombstones").add({ noteId: "legacy-672", deletionId: "synthetic-deletion", deletedAt: Date.now() });
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
      return await getStoredNotes();
    });
    const recovery = await context.newPage();
    await recovery.goto(`${origin}/emergency-restore.html`);
    const collections = Array.from({ length: 26 }, (_, n) => ({ id: `legacy-c${n}`, name: `Fixture ${n}` }));
    const notes = Array.from({ length: 673 }, (_, n) => ({ id: `legacy-${n}`, title: `Legacy ${n}`,
      body: n < 20 ? "![synthetic](attachment://missing)" : `Body ${n}`, deletedAt: n < 80 ? stamp : null,
      tags: n < 15 ? [`undefined-${n % 11}`] : [], collectionId: `legacy-c${n % 26}` }));
    const file = { backupAt: stamp, notes, collections, draftRaw: JSON.stringify({ id: "legacy-671", body: "unapplied draft" }) };
    await recovery.locator("#emergencyFile").setInputFiles({ name: "fixture.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await recovery.locator("#restorePreview").getByText(/旧緊急JSON/).waitFor();
    assert.match(await recovery.locator("#restorePreview").innerText(), /競合 1件.*完全削除済み 1件/);
    assert.deepEqual(await page.evaluate(() => getStoredNotes()), seed);
    await recovery.locator("#restoreConfirm").check();
    await recovery.locator("#restoreRun").click();
    await recovery.locator("#restoreStatus").getByText(/部分復元を実行/).waitFor();
    assert.match(await recovery.locator("#restoreStatus").innerText(), /保留 20 件/);
    const actual = (await page.evaluate(() => getStoredNotes())).filter(note => note.id.startsWith("legacy-"));
    assert.equal(actual.length, 652);
    assert.equal(actual.find(note => note.id === "legacy-671").body, "saved");
    assert.equal(actual.some(note => note.id === "legacy-672"), false);
    assert.equal(actual.filter(note => note.deletedAt).length, 60);
    assert.deepEqual(actual.filter(note => note.id !== "legacy-671").map(note => [note.id, note.body]).sort(),
      notes.slice(20, 671).map(note => [note.id, note.body]).sort());
    console.log(JSON.stringify({ engine, mode: "legacy", input: 673, addedNotes: 651, held: 20, existing: 1, tombstoned: 1, untouchedBeforeConfirm: true }));
  }

  async function folderRestore() {
    const { page } = await open("folder");
    await page.evaluate(async stamp => {
      const opfs = await navigator.storage.getDirectory();
      const folder = await opfs.getDirectoryHandle("synthetic-folder", { create: true });
      window.showDirectoryPicker = async () => folder;
      const { root } = await localFs.ensureWorkspaceLayout(folder);
      const sync = { notes: {}, assets: {}, excluded: [] };
      for (let i = 0; i < 3; i++) {
        const id = `folder-${i}`;
        const fileName = `${id}.md`;
        const claims = i === 0 ? [{ id: "folder-pdf", fileName: "fixture.pdf", mimeType: "application/pdf", kind: "pdf" }] : [];
        const note = { id, title: id, body: `Content ${i}`, createdAt: stamp, updatedAt: stamp, deletedAt: i === 1 ? stamp : null };
        const markdown = serializeLocalNote(note, note.body, claims);
        sync.notes[id] = { fileName, hash: contentHash(markdown), attachmentIds: claims.map(item => item.id) };
        await localFs.writeFile(root, `notes/${fileName}`, markdown);
      }
      sync.assets["folder-pdf"] = { fileName: "fixture.pdf", memoId: "folder-0", mimeType: "application/pdf" };
      await localFs.writeFile(root, "assets/fixture.pdf", new Blob(["%PDF-1.4\nSynthetic fixture\n"]));
      await localFs.writeJson(root, "sync-state.json", sync);
      window.readFolderFixture = async () => (await localFs.readFile(root, "assets/fixture.pdf")).text();
    }, stamp);
    await page.locator("#settingsBtn").click();
    await page.locator("#selectLocalFolderBtn").evaluate(button => button.click());
    await page.waitForFunction(() => localDirectoryHandle && !localFolderSelectionInProgress);
    await page.locator("#restoreFromLocalBtn").evaluate(button => button.click());
    await page.waitForFunction(() => /復元結果/.test(localFolderStatus.textContent));
    const state = await page.evaluate(async () => ({ count: (await getStoredNotes()).filter(note => note.id.startsWith("folder-")).length,
      trash: (await getStoredNotes()).filter(note => note.id === "folder-1" && note.deletedAt).length,
      files: await Promise.all((await getAttachmentsForMemo("folder-0")).map(async item => ({ id: item.id, mimeType: item.mimeType, data: await item.blob.text() }))),
      file: await readFolderFixture() }));
    assert.equal(state.count, 3);
    assert.equal(state.trash, 1);
    assert.equal(state.files.length, 1);
    assert.equal(state.files[0].id, "folder-pdf");
    assert.equal(state.files[0].mimeType, "application/pdf");
    assert.equal(state.files[0].data, state.file);
    console.log(JSON.stringify({ engine, mode: "folder", restored: 3, managedPdf: 1, trash: 1, sameAttachmentIdAndBytes: true }));
  }

  try {
    if (process.argv[3] === "legacy") return await legacyRestore();
    if (process.argv[3] === "folder") return await folderRestore();
    const { page: producer } = await open("producer");
    await producer.evaluate(async ({ stamp, png }) => {
      const tx = db.transaction(["notes", "attachments", "collections", "tags"], "readwrite");
      const notes = tx.objectStore("notes");
      notes.clear();
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
      for (let n = 0; n < 26; n++) tx.objectStore("collections").put({ id: `fixture-col-${n}`, name: `Fixture ${n}`,
        parentId: n === 0 ? null : "fixture-col-0", sortOrder: n, createdAt: stamp, updatedAt: stamp });
      for (let n = 0; n < 11; n++) tx.objectStore("tags").put({ id: `fixture-tag-${n}`, name: `Fixture Tag ${n}`, color: "#2468ac", createdAt: stamp, updatedAt: stamp });
      for (let n = 0; n < 659; n++) {
        const id = `synthetic-note-${n}`;
        const body = `Synthetic content ${n}` + (n < 77 ? `\n\n![Fixture](attachment://fixture-asset-${n})` : "");
        notes.add({ id, title: `Synthetic ${n}`, body, revision: 1, tags: [`fixture-tag-${n % 11}`], collectionId: `fixture-col-${n % 26}`,
          createdAt: stamp, updatedAt: stamp, bodyUpdatedAt: stamp, deletedAt: n >= 592 ? stamp : null });
        if (n < 77) tx.objectStore("attachments").add({ id: `fixture-asset-${n}`, memoId: id, fileName: `Fixture ${n}.png`,
          kind: "image", mimeType: "image/png", blob: new Blob([bytes], { type: "image/png" }), size: bytes.length });
      }
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    }, { stamp, png });
    await producer.evaluate(() => createNote("Deleted fixture", "obsolete", {id:"bv3-deleted"}));
    const exported = producer.waitForEvent("download");
    await producer.locator("#settingsBackupBtn").evaluate(button => button.click());
    const archivePath = path.join(area, "synthetic-export.zip");
    await (await exported).saveAs(archivePath);
    producer.on("dialog", dialog => dialog.accept());
    await producer.evaluate(async () => {
      await moveMemosToTrash(["bv3-deleted"]);
      await permanentlyDeleteMemos(["bv3-deleted"]);
    });
    const expected = await snapshot(producer);
    assert.equal(expected.notes.length, 659);
    assert.equal(expected.attachments.length, 77);
    assert.equal(expected.collections.length, 26);
    assert.equal(expected.tags.length, 11);
    assert.equal(expected.notes.filter(row => row[4]).length, 67);
    const first = await open("portable-control");
    const before = await snapshot(first.page);
    await first.page.locator("#importMarkdownZipInput").setInputFiles(archivePath);
    await first.page.locator("#backupPreviewDialog").waitFor({ state: "visible" });
    assert.deepEqual(await snapshot(first.page), before);
    assert.equal(await first.page.locator("#confirmBackupPreviewBtn").isDisabled(), true);
    assert.equal(await first.page.evaluate(() => activeBackupPreview.plan.historyStatus), "unknown");
    await first.context.close();
    const {page: target, context: receiver} = await open("receiver", workspace);
    await target.locator("#start-transfer").click();
    await target.locator("#status").getByText(/この番号を/).waitFor();
    const request = await target.locator("#target-request").textContent();
    assert.match(request, /^[0-9a-f-]{36}$/);
    await producer.goto(workspace);
    await producer.locator("#source-request").fill(request);
    await producer.locator("#transfer-freeze").check();
    await producer.locator("#issue-transfer").click();
    await producer.locator("#status").getByText(/完全バックアップが必要/).waitFor();
    await producer.locator("#quiet").check();
    const incoming = path.join(area, "transfer.mnbackup");
    const download = producer.waitForEvent("download");
    await producer.locator("#issue-transfer").click();
    await (await download).saveAs(incoming);
    const digest = await producer.locator("#source-digest").textContent();
    const original = await fs.readFile(incoming);
    assert.equal(createHash("sha256").update(original).digest("hex"), digest);
    await target.locator("#transfer-file").setInputFiles(incoming);
    await target.locator("#transfer-digest").fill("0".repeat(64));
    await target.locator("#preview-transfer").click();
    await target.locator("#status").getByText(/照合できません/).waitFor();
    assert.equal(await target.locator("#checkpoint").isDisabled(), true);
    await target.locator("#transfer-digest").fill(digest);
    await target.locator("#preview-transfer").click();
    await target.waitForFunction(() => !document.querySelector("#checkpoint").disabled);
    assert.equal(await target.locator("#confirm").isDisabled(), true);
    const checkpoint = target.waitForEvent("download");
    await target.locator("#checkpoint").click();
    await (await checkpoint).saveAs(path.join(area, "before.mnbackup"));
    await target.locator("#confirm").click();
    await target.locator("#status").getByText(/復元完了・読戻し一致/).waitFor();
    await receiver.close();
    const {page: reopened} = await open("receiver", workspace);
    await reopened.locator("#inspect").click();
    await reopened.waitForFunction(() => !document.querySelector("#export").disabled);
    assert.deepEqual(await snapshot(reopened, true), expected);
    const resaved = reopened.waitForEvent("download");
    await reopened.locator("#export").click();
    const restoredPath = path.join(area, "reopened.mnbackup");
    await (await resaved).saveAs(restoredPath);
    async function readSnapshot(file) {
      return reopened.evaluate(async data => {
        const {decode} = await import("./archive.js");
        const {manifest, state} = await decode(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]));
        return {inventory:manifest.inventory, counts:manifest.counts, kind:manifest.coverage,
          deleted:state["note-tombstones"], revived:state.notes.some(row => row.id === "bv3-deleted"),
          normalDb:(await indexedDB.databases()).some(row => row.name === "memo-nexus")};
      }, (await fs.readFile(file)).toString("base64"));
    }
    const src = await readSnapshot(incoming);
    assert.deepEqual(src.deleted.map(row => row.noteId), ["bv3-deleted"]);
    assert.equal(src.revived, false);
    assert.equal(src.normalDb, false);
    assert.equal(src.counts.attachments, expected.attachments.length);
    assert.equal(src.counts.notes, expected.notes.length + expected.otherNotes.length);
    assert.deepEqual(await readSnapshot(restoredPath), src);
    const refused = await reopened.evaluate(async bytes => {
      const {previewTransfer, openWorkspace} = await import("./storage.js");
      const {decode, sha} = await import("./archive.js");
      const file = new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))]);
      const db = await openWorkspace();
      try {
        const generation = (await decode(file)).manifest.generation;
        const failures = [];
        for (const req of [crypto.randomUUID(), generation.split("/")[1]]) {
          try { await previewTransfer(db, file, req, await sha(file)); }
          catch (e) { failures.push(e.message); }
        }
        return failures;
      } finally { db.close(); }
    }, original.toString("base64"));
    assert.match(refused[0], /受付番号/);
    assert.match(refused[1], /既に使用/);
    const controls = await producer.evaluate(async reqId => {
      const {readSource} = await import("./storage.js");
      const req = indexedDB.open("memo-nexus", 8);
      const db = await new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
      async function change(store, key, replacement) {
        const tx = db.transaction(store, "readwrite"), rows = tx.objectStore(store), read = rows.get(key);
        read.onsuccess = () => replacement ? rows.put(replacement) : rows.delete(key);
        await new Promise((ok,no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); });
        return read.result;
      }
      const errors = [];
      try {
        for (const [store, key, replacement] of [
          ["note-tombstones", "bv3-deleted"], ["local-config", MemoNexusNoteTombstone.RESTORE_HISTORY_KEY],
          ["attachments", "fixture-asset-0"], ["collections", "fixture-col-0", {id:"fixture-col-0", parentId:"fixture-col-1"}],
        ]) {
          // Keep a detached copy before removing an IDB-backed file. WebKit can
          // release the Blob's backing file as soon as deletion commits.
          let detached;
          if (store === "attachments") {
            const get = db.transaction(store).objectStore(store).get(key);
            const row = await new Promise((ok,no) => { get.onsuccess = () => ok(get.result); get.onerror = () => no(get.error); });
            detached = {...row, blob:new Blob([await row.blob.arrayBuffer()], {type:row.blob.type})};
          }
          const old = await change(store, key, replacement);
          try { await readSource(true, async () => true, reqId); }
          catch (e) { errors.push(e.message); }
          finally { await change(store, key, detached || old); }
        }
      } finally { db.close(); }
      return errors;
    }, request);
    assert.equal(controls.length, 4);
    for (const [i,pattern] of [/削除履歴/, /削除履歴/, /添付/, /親子/].entries()) assert.match(controls[i], pattern);
    console.log(JSON.stringify({ engine, notes:659, mimeAndBytes:77, collections:26, tags:11,
      trash:67, deletionHistory:src.deleted.length, revived:src.revived, normalDb:src.normalDb,
      inventoryMatches:src.inventory.length, incompleteRejected:true, mismatchRejected:true,
      sourceRejections:controls, replayRejected:true, occupiedRejected:true, oldZipBlocked:true, restart:true, sourceSha256:digest }));
  } finally {
    await Promise.allSettled(contexts.map(context => context.close()));
    server.closeAllConnections();
    server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
