"use strict";

const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { chromium } = require("playwright");
const { createServer, openApp, saved, appReady } = require("./note-conflict-test-support.cjs");

const group = "fictional-cas-collection";
const body = "架空の未保存原稿\n  trailing whitespace\t📝\n";
const text = "fictional baseline";
let browser, server, origin;

before(async () => {
  browser = await chromium.launch({ channel: process.env.MEMO_SAVE_CHANNEL || "msedge" });
  server = createServer(process.env.MEMO_SAVE_APP_ROOT || __dirname);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server ? server.close(resolve) : resolve());
});

async function isolated(t) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    return route.fulfill({ status: 200, body: "" });
  });
  return async (path = "", { missMemoSync = false } = {}) => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("dialog", (dialog) => dialog.accept());
    if (missMemoSync) {
      await page.addInitScript(() => {
        const add = BroadcastChannel.prototype.addEventListener;
        BroadcastChannel.prototype.addEventListener = function (type, ...args) {
          if (this.name !== "memo-nexus-sync" || type !== "message") add.call(this, type, ...args);
        };
      });
    }
    await openApp(page, `${origin}/index.html${path}`);
    return page;
  };
}

async function seed(page) {
  return page.evaluate(async (id) => {
    await putCollection({ id, name: id, parentId: null, isSystem: false, sortOrder: 1 });
    collections = await getAllCollections();
    await mutateNotesAtomically([currentId], (note) => { note.collectionId = id; });
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    canvas.getContext("2d").fillRect(0, 0, 2, 2);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const image = new File([blob], "fictional.png", { type: "image/png" });
    const previous = await prepareAttachmentFile(image, "image", currentId);
    previous.source = { type: "web-clip" };
    const manual = await prepareAttachmentFile(image, "image", currentId);
    await putAttachments([previous, manual]);
    return { id: currentId, previous: previous.id, manual: manual.id, size: blob.size, png: canvas.toDataURL("image/png").split(",")[1] };
  }, group);
}

async function read(page, id) {
  return page.evaluate(async ({ id, group }) => {
    const note = (await getStoredNoteSnapshots([id])).get(id);
    const attachments = await Promise.all((await getAttachmentsForMemo(id)).map(async (row) => ({
      id: row.id, memoId: row.memoId, source: row.source?.type,
      bytes: Array.from(new Uint8Array(await row.blob.arrayBuffer()))
    })));
    return { note, attachments, folder: (await getAllCollections()).find((row) => row.id === group) };
  }, { id, group });
}

const clipUrl = "https://example.invalid/fixture";

function clipFor(fixture) {
  return {
    title: "Fictional clip", url: clipUrl, host: "example.invalid",
    selection: "CLIP_TEXT\n\n<!-- memo-nexus:web-clip-image:web-clip-image-1 -->",
    clipMode: "page", capturedAt: "2026-12-31T00:00:00.000Z",
    images: [{ token: "web-clip-image-1", status: "ready", selected: true, dataBase64: fixture.png,
      mimeType: "image/png", size: fixture.size, fileName: "fictional.png", alt: "fictional" }]
  };
}

async function write(page, writer, fixture) {
  return page.evaluate(async ({ writer, clip, group }) => {
    try {
      if (writer === "collection") await deleteCollectionSafely(group);
      else await createWebClipNoteWithImages(clip.title, clip, { type: "web-clip" }, group, globalThis.testSelectedClipTarget || currentNote());
      return { ok: true };
    } catch (error) { return { ok: false, code: error.code, message: error.message }; }
  }, { writer, clip: clipFor(fixture), group });
}

for (const writer of ["webclip", "collection"]) {
  test(`${writer} rejects a stale revision without updating the note or its side stores`, { timeout: 30000 }, async (t) => {
    const open = await isolated(t), first = await open(), fixture = await seed(first);
    const stale = await open("", { missMemoSync: true });
    // Model a tab that missed a notification while preserving actual writers and IndexedDB.
    const base = await stale.evaluate(() => noteSaveBases.get(currentId).revision);
    await first.locator("#editor").fill(body);
    const prior = await saved(first, fixture.id, body);
    assert.ok(prior.stored.revision > base);
    const before = await read(first, fixture.id);
    const result = await write(stale, writer, fixture);
    assert.equal(result.code, "NOTE_SAVE_CONFLICT", JSON.stringify(result));
    assert.deepEqual(await read(first, fixture.id), before);
    assert.notEqual(await stale.locator("#browserSaveStatusBtn").getAttribute("data-state"), "saved");
    if (writer === "webclip") {
      const recoveries = await stale.evaluate((id) => noteConflictStore.readDrafts(db, id), fixture.id);
      assert.equal(recoveries.length, 1);
      assert.equal(recoveries[0].webClipRetry, true);
      assert.match(recoveries[0].body, /CLIP_TEXT/);
      assert.doesNotMatch(recoveries[0].body, /attachment:/);
      assert.equal(await stale.locator("[data-memo-conflict-resume]").isDisabled(), true);
      await stale.reload({ waitUntil: "commit" });
      await appReady(stale);
      await stale.evaluate((id) => openNote(id), fixture.id);
      const retry = await write(stale, writer, fixture);
      assert.equal(retry.ok, true, retry.message);
    }
  });

  test(`${writer} success is readable with the note and all side effects after reload`, { timeout: 30000 }, async (t) => {
    const open = await isolated(t), page = await open(), fixture = await seed(page);
    await page.locator("#editor").fill(text);
    const prior = await saved(page, fixture.id, text);
    const before = await read(page, fixture.id);
    const result = await write(page, writer, fixture);
    assert.equal(result.ok, true, result.message);
    const committed = await read(page, fixture.id);
    if (writer === "webclip") {
      const asset = committed.attachments.find((row) => row.source === "web-clip");
      assert.ok(committed.note.body.includes(asset.id), JSON.stringify(committed.note));
    }
    await page.reload({ waitUntil: "commit" });
    await appReady(page);
    const after = await read(page, fixture.id);
    assert.ok(after.note.revision > prior.stored.revision);
    assert.deepEqual(after.attachments.find((row) => row.id === fixture.manual), before.attachments.find((row) => row.id === fixture.manual));
    if (writer === "webclip") {
      assert.deepEqual(after.folder, before.folder);
      const replacement = after.attachments.find((row) => row.source === "web-clip");
      assert.notEqual(replacement.id, fixture.previous);
      assert.equal(replacement.memoId, fixture.id);
      assert.deepEqual(replacement.bytes, before.attachments.find((row) => row.id === fixture.previous).bytes);
      assert.ok(after.note.body.includes(replacement.id), JSON.stringify(after.note));
    } else {
      assert.equal(after.folder, undefined);
      assert.equal(after.note.collectionId, "system-unclassified");
      assert.equal(after.note.body, text);
      assert.deepEqual(after.attachments, before.attachments);
    }
    await page.evaluate((id) => openNote(id), fixture.id);
    await page.locator("#editor").fill("ordinary edit after reload");
    await saved(page, fixture.id, "ordinary edit after reload");
  });
}

test("a stale tab cannot move a memo into a collection deleted by another tab", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), first = await open();
  await seed(first);
  const memo = await first.evaluate(() => createNote("fictional outside memo", "outside"));
  const stale = await open("", { missMemoSync: true });
  await first.evaluate((id) => deleteCollectionSafely(id), group);
  const before = await read(first, memo.id);
  assert.equal(before.folder, undefined);
  const message = await stale.evaluate(async ({ id, group }) => {
    try { await moveMemosToCollection([id], group); } catch (error) { return error.message; }
    return "";
  }, { id: memo.id, group });
  assert.match(message, /移動先コレクションが削除されました/);
  assert.deepEqual(await read(first, memo.id), before);
});

test("same-URL reclip rolls back an aborted attachment replacement and can retry in the dialog", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), page = await open(), fixture = await seed(page);
  await page.evaluate(async (url) => {
    await mutateNotesAtomically([currentId], (note) => {
      note.source = { type: "web-clip", url, retained: "existing metadata" };
      note.isFlagged = true;
    });
  }, clipUrl);
  const previous = await read(page, fixture.id);
  await page.evaluate((clip) => {
    openWebClipDialog(clip);
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      if (this.name === ATTACHMENT_STORE_NAME && row.source?.type === "web-clip") {
        IDBObjectStore.prototype.put = put;
        request.addEventListener("success", () => {
          window.testAbortedClip = true;
          this.transaction.abort();
        }, { once: true });
      }
      return request;
    };
  }, clipFor(fixture));
  assert.equal(await page.locator('#webClipDialog input[name="webClipSaveMode"][value="update"]').isChecked(), true);
  await page.locator("#saveWebClipBtn").click();
  await page.waitForFunction(() => window.testAbortedClip && !webClipSaveInProgress);
  assert.equal(await page.locator("#webClipDialog").isVisible(), true);
  assert.equal(await page.locator("#webClipReceivedStatus").getAttribute("data-outcome"), "failure");
  assert.match(await page.locator("#webClipSelection").inputValue(), /CLIP_TEXT/);
  assert.deepEqual(await read(page, fixture.id), previous);

  await page.locator("#saveWebClipBtn").click();
  await page.locator("#webClipDialog").waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => currentId), fixture.id);
  await page.reload({ waitUntil: "commit" });
  await appReady(page);
  const after = await read(page, fixture.id);
  assert.ok(after.note.revision > previous.note.revision);
  assert.match(after.note.body, /CLIP_TEXT/);
  assert.equal(after.note.collectionId, previous.note.collectionId);
  assert.equal(after.note.isFlagged, previous.note.isFlagged);
  assert.equal(after.note.source.retained, previous.note.source.retained);
  assert.equal(after.note.source.url, clipUrl);
  assert.equal(after.attachments.some((row) => row.id === fixture.previous), false);
  assert.deepEqual(after.attachments.find((row) => row.id === fixture.manual), previous.attachments.find((row) => row.id === fixture.manual));
  const replacement = after.attachments.find((row) => row.source === "web-clip");
  assert.equal(replacement.memoId, fixture.id);
  assert.ok(after.note.body.includes(replacement.id));
  assert.equal(after.note.source.images[0].attachmentId, replacement.id);
});

test("a Web Clip proposal rejects the old selection even after the editor adopts a newer base", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), first = await open(), fixture = await seed(first), second = await open();
  await second.evaluate(() => { globalThis.testSelectedClipTarget = structuredClone(currentNote()); });
  await first.locator("#editor").fill(body);
  await saved(first, fixture.id, body);
  await second.waitForFunction((body) => editor.value === body && noteSaveBases.get(currentId).body === body, body);
  const before = await read(first, fixture.id);
  const result = await write(second, "webclip", fixture);
  assert.equal(result.code, "NOTE_SAVE_CONFLICT", JSON.stringify(result));
  assert.deepEqual(await read(first, fixture.id), before);
});

test("pagehide preserves a later draft during terminal deletion even after the same revision was mirrored", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), page = await open();
  const mirror = await page.evaluate(async (body) => {
    const id = currentId;
    editor.value = "fictional earlier draft";
    applyCurrentEditorDraft(currentNote());
    forceFlushDraftMirror();
    await handleMemoSyncMessage({ type: "memo-permanent-delete-started", memoIds: [id], deletionId: "fictional-delete" });
    editor.value = body;
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    return JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)).body;
  }, body);
  assert.equal(mirror, body);
});

test("switching waits for a terminal deletion when the editor still has newer text", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), page = await open();
  const observed = await page.evaluate(async (body) => {
    const id = currentId;
    const other = await createNote("fictional other note", "other");
    const notice = { memoIds: [id], deletionId: "fictional-delete" };
    await handleMemoSyncMessage({ ...notice, type: "memo-permanent-delete-started" });
    editor.value = body;
    openNote(other.id);
    const retained = currentId === id && editor.value === body;
    const mirror = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY))?.body;
    await handleMemoSyncMessage({ ...notice, type: "memo-permanent-delete-aborted" });
    openNote(other.id);
    return { retained, mirror, switched: currentId === other.id };
  }, body);
  assert.deepEqual(observed, { retained: true, mirror: body, switched: true });
});

async function assertExport(page, id) {
  const list = page.locator("#noteConflictHost details");
  if (!await page.locator("[data-conflict-draft-body]").isVisible()) {
    await list.locator("summary").click();
    await list.getByRole("button", { name: /原稿を確認/ }).first().click();
  }
  assert.equal(await page.locator("[data-conflict-draft-body]").textContent(), body);
  assert.equal(await page.locator("[data-memo-conflict-resume]").isDisabled(), true);
  const download = page.waitForEvent("download");
  await page.locator("[data-memo-conflict-export]").click();
  const chunks = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(body));
  assert.equal(await page.evaluate(async (id) => (await getStoredNoteSnapshots([id])).has(id), id), false);
}

for (const fail of [false, true]) {
  test(`full deletion ${fail ? "offers export when the recovery transaction aborts" : "preserves the live editor across reload"}`,
    { timeout: 30000 }, async (t) => {
      const open = await isolated(t), deleter = await open();
      const id = await deleter.evaluate(() => currentId);
      await deleter.locator("#editor").fill(text);
      await saved(deleter, id, text);
      const editorPage = await open();
      await deleter.evaluate((id) => moveMemosToTrash([id]), id);
      await editorPage.evaluate(({ id, body, fail }) => {
        if (currentId !== id) throw new Error("The editor must still show the target");
        if (fail) {
            // Inject an abort only in this tab's recovery write.
          const open = db.transaction.bind(db);
          db.transaction = (scope, mode) => {
            const transaction = open(scope, mode);
            if (scope === "note-conflicts" && mode === "readwrite") transaction.abort();
            return transaction;
          };
        }
        editor.value = body;
        applyCurrentEditorDraft(currentNote());
        if (!noteSaveFoundation.isDirty(id)) throw new Error("The editor must have an unsaved draft");
      }, { id, body, fail });
      await deleter.evaluate((id) => permanentlyDeleteMemos([id]), id);
      await editorPage.locator("[data-conflict-draft-body]").waitFor();
      await assertExport(editorPage, id);
      if (fail) {
        assert.equal(await editorPage.locator("#browserSaveStatusBtn").getAttribute("data-state"), "preservation-error");
      } else {
        await editorPage.reload({ waitUntil: "commit" });
        await appReady(editorPage);
        await assertExport(editorPage, id);
      }
    });
}

test("startup preserves even an aged mirror for a tombstoned memo and allows popout export", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), page = await open();
  const id = await page.evaluate(async ({ body }) => {
    const id = currentId;
    await moveMemosToTrash([id]);
    await permanentlyDeleteMemos([id]);
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
      id, title: "fictional mirror", body, draftSavedAt: Date.now() - DRAFT_MAX_AGE_MS - 1000
    }));
    return id;
  }, { body });
  await page.reload({ waitUntil: "commit" });
  await appReady(page);
  await assertExport(page, id);
  const popout = await open(`?popout=${encodeURIComponent(id)}`);
  await assertExport(popout, id);
});

test("full deletion rejects a stale trash selection after another tab restores the memo", { timeout: 30000 }, async (t) => {
  const open = await isolated(t), first = await open(), fixture = await seed(first);
  await first.evaluate((id) => moveMemosToTrash([id]), fixture.id);
  const stale = await open("", { missMemoSync: true });
  assert.ok(await stale.evaluate((id) => noteForSave(id)?.deletedAt, fixture.id));
  await first.evaluate((id) => restoreMemos([id]), fixture.id);
  const before = await read(first, fixture.id);
  assert.equal(before.note.deletedAt, null);
  const error = await stale.evaluate(async (id) => {
    try { await permanentlyDeleteMemos([id]); } catch (error) { return error.message; }
    return "";
  }, fixture.id);
  assert.match(error, /完全削除の対象が変更されました/);
  assert.deepEqual(await read(first, fixture.id), before);
});
