"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright-offline");
const { createServer, openApp, appReady, saved } = require("../../note-conflict-test-support.cjs");

const root = path.resolve(process.env.MEMO_MEASURE_SOURCE || path.join(__dirname, "../.."));
const repetitions = 5;
const sizes = process.env.MEMO_MEASURE_SIZES?.split(",").map(Number) ?? [100, 659, 1000, 5000, 10000];
if (!sizes.length || sizes.some((size) => ![100, 659, 1000, 5000, 10000].includes(size)))
  throw new Error("Use only the fixed synthetic note counts.");
const attachmentSizes = [1024, 32768, 131072];
const body = "Synthetic memo body for performance checks. ".repeat(32);
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const duration = (start) => Math.round((performance.now() - start) * 100) / 100;

function stats(values) {
  const ordered = [...values].sort((a, b) => a - b);
  return { medianMs: ordered[Math.floor(ordered.length / 2)], maxMs: ordered.at(-1), minMs: ordered[0], samplesMs: values };
}

async function main() {
  const server = createServer(root, { dailyTrial: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/__memo_daily_trial__/";
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "MemoDailyMeasure-"));
  const results = [];
  let context;
  try {
    for (const size of sizes) {
      const profile = path.join(scratch, String(size));
      const launch = () => chromium.launchPersistentContext(profile, { viewport: { width: 1440, height: 960 }, headless: true,
        ...(process.env.MEMO_MEASURE_CHROMIUM ? { executablePath: process.env.MEMO_MEASURE_CHROMIUM } : {}),
      });
      context = await launch();
      let page = context.pages()[0];
      const first = performance.now();
      await openApp(page, url);
      const freshStartupMs = duration(first);
      await page.evaluate(({ size, body, attachmentSizes }) => new Promise((resolve, reject) => {
        const tx = db.transaction(["notes", "attachments", "collections", "tags"], "readwrite");
        const now = 1700000000000;
        tx.objectStore("notes").clear();
        for (let i = 0; i < 4; i++) {
          tx.objectStore("collections").add({ id: "perf-c-" + i, name: "Perf Collection " + i, parentId: null, sortOrder: i });
          tx.objectStore("tags").add({ id: "perf-t-" + i, name: "Perf Tag " + i, color: "#314560" });
        }
        for (let i = 0; i < size; i++) {
          const id = "perf-n-" + i;
          tx.objectStore("notes").add({ id, title: "Perf Memo " + i, body, revision: 1, tags: ["perf-t-" + i % 4],
            collectionId: "perf-c-" + i % 4, createdAt: now + i, updatedAt: now + i });
          if (i < 12) {
            const bytes = attachmentSizes[i % attachmentSizes.length];
            tx.objectStore("attachments").add({ id: "perf-a-" + i, memoId: id, fileName: id + ".pdf",
              mimeType: "application/pdf", size: bytes, kind: "pdf", blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }) });
          }
        }
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      }), { size, body, attachmentSizes });
      await context.close();

      const cold = performance.now();
      context = await launch();
      page = context.pages()[0];
      await openApp(page, url);
      const populatedStartupMs = duration(cold);
      page.on("dialog", (dialog) => dialog.accept());
      const cdp = await context.newCDPSession(page);
      await cdp.send("Performance.enable");
      const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
      const before = await metrics();
      await page.evaluate(() => {
        const rows = [];
        const observer = new PerformanceObserver((entries) => rows.push(...entries.getEntries().map(({ duration }) => duration)));
        observer.observe({ type: "longtask", buffered: false });
        window.memoPerformanceRows = rows;
      });
      const times = {};
      async function record(label, action) {
        const start = performance.now();
        await action();
        (times[label] ??= []).push(duration(start));
      }
      const paint = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const measureRender = (label, command) => record(label, async () => { await page.evaluate(command); await paint(); });

      for (let i = 0; i < repetitions; i++) {
        const id = "perf-n-" + i;
        await page.evaluate(() => { selectedCollectionId = null; selectedTagFilter = null; });
        await measureRender("memoList", () => renderList());
        await record("memoSwitch", async () => {
          await page.evaluate((id) => openNote(id), id);
          await page.waitForFunction((id) => currentId === id, id);
          await paint();
        });
        const text = "Updated synthetic note " + i + "\n" + body;
        const input = await page.evaluate((value) => new Promise((resolve) => {
          const started = performance.now();
          editor.value = value;
          editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
          requestAnimationFrame(() => resolve(performance.now() - started));
        }), text);
        (times.inputToAnimationFrame ??= []).push(Math.round(input * 100) / 100);
        await record("autosaveAfterInput", () => saved(page, id, text));
        await record("search", async () => {
          const query = "Perf Memo " + (size - 10 + i);
          await page.evaluate((query) => {
            searchInput.value = query;
            searchInput.dispatchEvent(new Event("input", { bubbles: true }));
          }, query);
          await page.waitForFunction((title) => {
            const found = [...memoList.querySelectorAll(".memo-title")];
            return found.length === 1 && found[0].textContent === title;
          }, query);
          await paint();
          await page.evaluate(() => { searchInput.value = ""; });
        });
        await measureRender("collectionSwitch", () => {
          selectedCollectionId = selectedCollectionId === "perf-c-0" ? "perf-c-1" : "perf-c-0";
          renderAll();
        });
        await measureRender("tagSwitch", () => {
          selectedTagFilter = selectedTagFilter === "perf-t-0" ? "perf-t-1" : "perf-t-0";
          renderList();
        });
        // Every sampled memo already has a card. Only this upload can complete this measurement.
        const filename = `perf-new-${size}-${i}.pdf`;
        const existing = page.locator(`#attachmentList [data-attachment-id="perf-a-${i}"]`);
        await existing.waitFor();
        const attachmentStart = performance.now();
        await page.locator("#attachmentInput").setInputFiles({ name: filename, mimeType: "application/pdf", buffer: pdf });
        let attachmentId;
        while (performance.now() - attachmentStart < 10000) {
          attachmentId = await page.evaluate(async ({ id, filename }) => {
            const rows = await getAttachmentsForMemo(id);
            return rows.find((row) => row.fileName === filename)?.id ?? null;
          }, { id, filename });
          if (attachmentId) break;
          await delay(15);
        }
        assert.ok(attachmentId, "The new attachment must be visible in a committed read transaction.");
        (times.attachmentPersisted ??= []).push(duration(attachmentStart));
        await record("attachmentReadback", async () => {
          const bytes = await page.evaluate(async ({ id, attachmentId }) => {
            const row = (await getAttachmentsForMemo(id)).find((item) => item.id === attachmentId);
            return row ? [...new Uint8Array(await row.blob.arrayBuffer())] : null;
          }, { id, attachmentId });
          assert.deepEqual(bytes, [...pdf]);
        });
        await page.locator(`#attachmentList [data-attachment-id="${attachmentId}"]`).waitFor({ state: "visible" });
        await paint();
        (times.attachmentDisplayed ??= []).push(duration(attachmentStart));
        const explicitText = text + "\nExplicit synthetic edit.";
        await record("explicitIndexedDbSave", async () => {
          await page.evaluate(async (body) => {
            editor.value = body;
            await saveCurrentNote();
          }, explicitText);
          await saved(page, id, explicitText);
        });
        await record("trash", () => page.evaluate((id) => moveMemosToTrash([id]), id));
        await record("restore", () => page.evaluate((id) => restoreMemos([id]), id));
        await page.evaluate((id) => moveMemosToTrash([id]), id);
        await record("permanentDelete", () => page.evaluate((id) => permanentlyDeleteMemos([id]), id));
      }
      await record("backupZip", async () => {
        const download = page.waitForEvent("download");
        await page.locator("#backupBtn").evaluate((button) => button.click());
        const file = await (await download).path();
        assert.ok((await fs.stat(file)).size > 0);
      });
      const after = await metrics();
      const longTasksMs = await page.evaluate(() => window.memoPerformanceRows);
      await record("warmReload", async () => { await page.reload(); await appReady(page); });
      await page.locator("#settingsBtn").click();
      await page.locator("#prepareOfflineBtn").click();
      await page.waitForFunction(() => document.querySelector("#offlinePreparationStatus").dataset.ready === "true");
      const storage = await page.evaluate(() => navigator.storage.estimate());
      await context.close();
      const startOffline = performance.now();
      context = await launch();
      await context.setOffline(true);
      await openApp(context.pages()[0], url);
      const offlineStartupMs = duration(startOffline);
      await context.close();
      results.push({
        notesAtSetup: size, bodyBytesAtSetup: Buffer.byteLength(body) * size,
        attachmentBytesAtSetup: attachmentSizes.reduce((sum, value) => sum + value, 0) * 4,
        attachmentSizes, freshStartupMs, populatedStartupMs, offlineStartupMs,
        actions: Object.fromEntries(Object.entries(times).map(([key, samples]) => [key, stats(samples)])),
        rendererTaskSeconds: after.TaskDuration - before.TaskDuration,
        jsHeapBytes: after.JSHeapUsedSize, jsHeapDeltaBytes: after.JSHeapUsedSize - before.JSHeapUsedSize,
        originStorageEstimate: storage, longTasksMs,
      });
    }
    console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform,
      release: os.release(), executable: process.env.MEMO_MEASURE_CHROMIUM ?? chromium.executablePath(), playwright: require("playwright-offline/package.json").version },
      repetitions, scope: "Chromium headless; browser and renderer resources only; synthetic notes", results }, null, 2));
  } finally {
    await context?.close().catch(() => {});
    server.close();
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
