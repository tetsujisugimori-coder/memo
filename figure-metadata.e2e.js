"use strict";
const { createHash } = require("node:crypto");
const { issueBackup, assertBackupBlocked, restoreIssuedBackup } = require("./portable-restore.e2e-support.js");
const { clickPaletteControl } = require("./feature-palette.e2e-support.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const playwright = require("playwright");

const image = fs.readFileSync(path.join(__dirname, "e2e-artifacts", "chart-png-example-light-390.png"));
const expected = {
  caption: "武田信玄像 <図>", dateLabel: "永禄12年", sourceName: "山梨県立博物館",
  sourceUrl: `https://example.org/archive?item=${"a".repeat(500)}`, sourceType: "primary",
  license: "CC BY 4.0", note: "一行目\n二行目 & <補足>"
};

async function openApp(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
  return { context, page, errors };
}

async function openFigureEditor(page) {
  await page.locator(".image-block").hover();
  await page.locator(".image-block-menu-toggle").click();
  await page.locator(".image-block-edit-figure").first().click();
  return page.locator(".figure-metadata-editor");
}

(async () => {
  const root = __dirname;
  const server = http.createServer((req, res) => {
    const relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".css") ? "text/css" : "application/javascript" });
      res.end(data);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright[process.env.MEMO_NEXUS_E2E_BROWSER || "chromium"].launch({ headless: true });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const first = await openApp(browser, origin);
    const { page } = first;
    await clickPaletteControl(page, "insertImageBlockBtn");
    await page.locator("#imageBlockInput").setInputFiles({ name: "figure.png", mimeType: "image/png", buffer: image });
    await page.locator(".image-block").waitFor({ timeout: 8000 }).catch(async (error) => {
      console.error(await page.evaluate(() => ({ currentId, body: editor.value, attachmentStatus: document.querySelector("#attachmentStatus")?.textContent, pendingImageInsertTarget, errors: window.onerror })));
      throw error;
    });
    assert.equal(await page.locator(".figure-metadata").count(), 0, "legacy image presentation stays unchanged");
    let panel = await openFigureEditor(page);
    for (const [label, value] of [["キャプション", expected.caption], ["年代・時期", expected.dateLabel], ["資料名", expected.sourceName],
      ["出典URL", expected.sourceUrl], ["権利・ライセンス", expected.license], ["補足", expected.note]])
      await panel.getByLabel(label).fill(value);
    await panel.getByLabel("資料種別").selectOption(expected.sourceType);
    await panel.getByText("資料情報を保存").click();
    await page.locator(".figure-metadata-main").getByText(expected.caption).waitFor();
    await page.waitForFunction(async () => {
      const note = (await getStoredNotes()).find((item) => item.id === currentId);
      return note && splitImageBlocks(note.body).some((block) => block.type === "image" && block.images[0].figureMetadata?.caption === "武田信玄像 <図>");
    });
    const noteId = await page.evaluate(() => currentId);
    await page.reload();
    await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
    await page.locator(".figure-metadata-main").getByText(expected.caption).waitFor();
    assert.deepEqual(await page.evaluate(() => splitImageBlocks(editor.value).find((block) => block.type === "image").images[0].figureMetadata), expected);
    await page.locator(".figure-metadata summary").click();
    assert.match(await page.locator(".figure-metadata details").innerText(), /CC BY 4\.0/);
    assert.equal(await page.locator(".figure-metadata a").getAttribute("href"), expected.sourceUrl);

    panel = await openFigureEditor(page);
    await panel.getByLabel("出典URL").fill("javascript:alert(1)");
    await panel.getByText("資料情報を保存").click();
    await page.locator(".figure-metadata details").getByText("javascript:alert(1)").waitFor({ state: "attached" });
    assert.equal(await page.locator(".figure-metadata a").count(), 0, "unsafe URL is text only");
    assert.equal(await page.locator(".figure-metadata script").count(), 0, "metadata is escaped");
    panel = await openFigureEditor(page);
    assert.equal(await panel.getByLabel("出典URL").inputValue(), "javascript:alert(1)");
    await panel.getByLabel("出典URL").fill(expected.sourceUrl);
    await panel.getByText("キャンセル").click();
    assert.equal(await page.locator(".figure-metadata a").count(), 0, "cancel keeps stored value");
    panel = await openFigureEditor(page);
    await panel.getByLabel("出典URL").fill(expected.sourceUrl);
    await panel.getByText("資料情報を保存").click();
    await page.waitForFunction(async () => {
      const note = (await getStoredNotes()).find((item) => item.id === currentId);
      return splitImageBlocks(note?.body).some((block) => block.type === "image" && block.images[0].figureMetadata?.sourceUrl?.startsWith("https:"));
    });

    const files = await page.evaluate(async () => {
      await flushSave();
      return (await buildPortableBackupZipFiles()).map((file) => ({ name: file.name, content: file.content instanceof Blob ? null : file.content }));
    });
    assert.equal(JSON.parse(files.find((file) => file.name === "manifest.json").content).version, 6);
    assert.ok(files.some((file) => file.name.startsWith("assets/")));
    const backup = await issueBackup(page);
    const parsed = await page.evaluate((bytes) => {
      const entries = parseStoredZipEntries(Uint8Array.from(bytes));
      return {
        names: entries.map((entry) => entry.name),
        manifest: JSON.parse(new TextDecoder().decode(entries.find((entry) => entry.name === "manifest.json").data))
      };
    }, [...backup]);
    assert.equal(parsed.manifest.version, 6);
    assert.ok(parsed.names.some((name) => name.startsWith("notes/")));
    assert.ok(parsed.names.some((name) => name.startsWith("assets/")));

    const second = await openApp(browser, origin);
    await assertBackupBlocked(second.page, backup, noteId);
    await restoreIssuedBackup(page, backup, noteId);
    const restored = await page.evaluate(async (id) => {
      const note = (await getStoredNotes()).find(item => item.id === id);
      return { metadata: splitImageBlocks(note.body).find(block => block.type === "image").images[0].figureMetadata,
        attachments: (await getAttachmentsForMemo(id)).length };
    }, noteId);
    assert.deepEqual(restored.metadata, expected);
    assert.equal(restored.attachments, 1);

    const oldBackup = Buffer.from(await page.evaluate(async (id) => {
      const files = await buildPortableBackupZipFiles();
      const markdown = files.find((file) => file.name.startsWith("notes/") && String(file.content).includes(`memoNexusId: "${id}"`));
      if (!markdown) throw new Error("note markdown missing");
      markdown.content = String(markdown.content).replace(/^<!-- memo-nexus:figure-metadata:[0-9a-f]+ -->\r?\n/gm, "");
      const manifest = files.find((file) => file.name === "manifest.json");
      const parsed = JSON.parse(manifest.content);
      parsed.version = 1;
      parsed.formatVersion = 1;
      // This fixture models a v1 archive, which predates the per-file digest inventory.
      delete parsed.inventory;
      delete parsed.coverage;
      delete parsed.attachmentIdentity;
      manifest.content = JSON.stringify(parsed);
      return Array.from(new Uint8Array(await (await makeZip(files)).arrayBuffer()));
    }, noteId));
    await assertBackupBlocked(second.page, oldBackup, noteId);
    const rescue = await second.context.newPage();
    const rescueErrors = [];
    rescue.on("pageerror", error => rescueErrors.push(error.message));
    await rescue.goto(new URL(await second.page.locator("#backupRescueLink").getAttribute("href"), origin).href);
    await rescue.locator("#rescue-file").setInputFiles({ name: "old-backup.zip", mimeType: "application/zip", buffer: oldBackup });
    const title = await page.evaluate(() => currentNote().title);
    await rescue.locator("#rescue-source").selectOption({ label: title });
    await rescue.locator("#prepare-rescue").click();
    await rescue.locator("#checkpoint").click();
    await rescue.locator("#confirm").click();
    await rescue.locator("#status").getByText(/復元完了・読戻し一致/).waitFor();
    await rescue.reload();
    const recovered = await rescue.evaluate(async () => {
      const { openWorkspace, inspectAndConfirm } = await import("./storage.js");
      const isolated = await openWorkspace();
      try {
        const { state } = await inspectAndConfirm(isolated);
        const [note] = state.notes;
        const [attachment] = state.attachments;
        return { note, noteCount: state.notes.length, attachmentCount: state.attachments.length,
          assetId: attachment.id, owner: attachment.memoId, bytes: Array.from(new Uint8Array(await attachment.blob.arrayBuffer())) };
      } finally { isolated.close(); }
    });
    assert.equal(recovered.noteCount, 1);
    assert.equal(recovered.attachmentCount, 1);
    assert.notEqual(recovered.note.id, noteId);
    assert.equal(recovered.owner, recovered.note.id);
    assert.equal(recovered.note.rescueOrigin.noteId, noteId);
    assert.equal(recovered.note.rescueOrigin.sha256, createHash("sha256").update(oldBackup).digest("hex"));
    assert.deepEqual(Buffer.from(recovered.bytes), image);
    const rescuedImage = await second.page.evaluate(body =>
      splitImageBlocks(body).find(block => block.type === "image").images[0], recovered.note.body);
    assert.equal(rescuedImage.id, recovered.assetId);
    assert.equal(rescuedImage.figureMetadata, undefined);
    assert.deepEqual(await second.page.evaluate(async id => (await getStoredNotes()).filter(note => note.id === id),
      recovered.note.id), []);
    assert.deepEqual(rescueErrors, []);

    await page.locator(".image-block").hover();
    await page.locator(".image-block-menu-toggle").click();
    await page.locator(".image-block-add").click();
    await page.locator("#imageBlockInput").setInputFiles({ name: "second.png", mimeType: "image/png", buffer: image });
    await page.locator(".image-block-open").nth(1).waitFor();
    await page.locator(".image-block").hover();
    await page.locator(".image-block-menu-toggle").click();
    await page.locator(".image-block-edit-figure").nth(1).click();
    panel = page.locator(".figure-metadata-editor");
    await panel.getByLabel("キャプション").fill("2枚目だけの資料");
    await panel.getByText("資料情報を保存").click();
    await page.waitForFunction(() => {
      const block = splitImageBlocks(editor.value).find((item) => item.type === "image");
      return block.images[0].figureMetadata?.caption === "武田信玄像 <図>"
        && block.images[1].figureMetadata?.caption === "2枚目だけの資料";
    });
    await page.locator(".image-block").hover();
    await page.locator(".image-block-menu-toggle").click();
    await page.locator(".image-block-swap").click();
    assert.deepEqual(await page.evaluate(() => splitImageBlocks(editor.value).find((item) => item.type === "image").images.map((item) => item.figureMetadata.caption)),
      ["2枚目だけの資料", "武田信玄像 <図>"]);
    await page.locator(".figure-metadata-main").first().getByText("2枚目だけの資料").waitFor();
    await page.locator(".image-block").hover();
    await page.locator(".image-block-menu-toggle").click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator(".image-block-remove").first().click();
    assert.equal(await page.evaluate(() => splitImageBlocks(editor.value).find((item) => item.type === "image").images[0].figureMetadata.caption), expected.caption);
    assert.deepEqual([...first.errors, ...second.errors], []);
    await first.context.close();
    await second.context.close();
    process.stdout.write("Figure metadata E2E: PASS\n");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
