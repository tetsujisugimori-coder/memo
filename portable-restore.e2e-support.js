"use strict";
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { snapshot } = require("./note-conflict-test-support.cjs");

async function issueBackup(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(() => downloadMarkdownZip())
  ]);
  assert.equal(await download.failure(), null);
  return readFile(await download.path());
}

async function previewBackup(page, buffer) {
  await page.locator("#importMarkdownZipInput").setInputFiles({
    name: "backup.zip", mimeType: "application/zip", buffer
  });
  await page.locator("#backupPreviewDialog").waitFor({ state: "visible" });
  return page.evaluate(() => activeBackupPreview.plan.historyStatus);
}

async function assertBackupBlocked(page, buffer, noteId) {
  const before = await snapshot(page);
  assert.equal(await previewBackup(page, buffer), "unknown");
  assert.equal(await page.locator("#confirmBackupPreviewBtn").isDisabled(), true);
  assert.equal(await page.locator("#backupRescueLink").isVisible(), true);
  assert.equal(await page.evaluate(async id => (await getStoredNotes()).some(note => note.id === id), noteId), false);
  await page.locator("#cancelBackupPreviewBtn").click();
  assert.deepEqual(await snapshot(page), before, "blocked portable backup leaves the normal profile unchanged");
}

async function restoreIssuedBackup(page, buffer, noteId) {
  // Simulate an older, incomplete local copy in this disposable profile.
  // The archive and the deletion-history receipt are both issued by the product.
  const details = await page.evaluate(async id => {
    await flushSave();
    if (noteSaveFoundation.isDirty(id)) throw new Error("Restore fixture has unsaved edits");
    return { dbName: db.name, dbVersion: db.version, mirrorKey: DRAFT_STORAGE_KEY };
  }, noteId);
  const appUrl = page.url();
  const fixtureUrl = new URL("/__e2e_restore_fixture__", appUrl).href;
  await page.route(fixtureUrl, route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Restore fixture</title>" }), { times: 1 });
  await page.goto(fixtureUrl);
  // Navigate out of the app first so pagehide finishes mirroring the good copy
  // before the test places an older copy on disk.
  const expected = await page.evaluate(async ({ noteId, dbName, dbVersion, mirrorKey }) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, dbVersion);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = database.transaction(["notes", "attachments"], "readwrite");
      const notes = tx.objectStore("notes");
      const attachments = tx.objectStore("attachments");
      const originalRequest = notes.get(noteId);
      const assetsRequest = attachments.index("memoId").getAll(noteId);
      const expected = await new Promise((resolve, reject) => {
        tx.onabort = () => reject(tx.error || new Error("Restore fixture transaction stopped"));
        assetsRequest.onsuccess = () => {
          const original = originalRequest.result;
          if (!original) { tx.abort(); return; }
          const assets = assetsRequest.result;
          notes.put({ ...original, body: "Incomplete E2E fixture", updatedAt: 1, bodyUpdatedAt: 1 });
          for (const asset of assets) attachments.delete(asset.id);
          tx.oncomplete = () => resolve({ body: original.body, title: original.title, collectionId: original.collectionId,
            attachmentIds: assets.map(asset => asset.id).sort() });
        };
      });
      const mirror = JSON.parse(localStorage.getItem(mirrorKey));
      if (mirror?.id === noteId) {
        if (mirror.body !== expected.body || mirror.title !== expected.title) throw new Error("Restore fixture has a distinct draft mirror");
        localStorage.removeItem(mirrorKey);
      }
      return expected;
    } finally { database.close(); }
  }, { ...details, noteId });
  await page.goto(appUrl);
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  assert.equal(await previewBackup(page, buffer), "verified");
  assert.equal(await page.evaluate(id => activeBackupPreview.plan.noteDecisions.find(note => note.id === id)?.kind, noteId), "update");
  await page.locator("#confirmBackupPreviewBtn").click();
  await page.locator("#backupPreviewStatus").getByText(/取り込みが完了しました/).waitFor();
  await page.locator("#cancelBackupPreviewBtn").click();
  await page.reload();
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  await page.evaluate(id => openNote(id), noteId);
  await page.waitForFunction(id => currentId === id && !editor.readOnly, noteId);
  assert.deepEqual(await page.evaluate(async id => {
    const note = (await getStoredNotes()).find(row => row.id === id);
    return { body: note?.body, title: note?.title, collectionId: note?.collectionId,
      attachmentIds: (await getAttachmentsForMemo(id)).map(asset => asset.id).sort() };
  }, noteId), expected, "same-profile restore persists body, title, collection, and attachment IDs");
}

module.exports = { issueBackup, assertBackupBlocked, restoreIssuedBackup };
