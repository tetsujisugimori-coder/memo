"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium, webkit } = require("playwright");

const root = __dirname;
const title = "選択元の架空メモ";
const selection = "  青い鳥\n窓辺にいる。 ";
const body = "送らない先頭\n" + selection + "\n送らない末尾";
const mime = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml" };

async function selectText(page) {
  await page.locator("#editor").evaluate((element, text) => {
    const start = element.value.indexOf(text);
    if (start < 0) throw new Error("The fixture selection is missing");
    element.focus();
    element.setSelectionRange(start, start);
  }, selection);
  for (let index = 0; index < selection.length; index += 1) await page.keyboard.press("Shift+ArrowRight");
  await page.waitForFunction((text) => pendingAiTextSelection?.selectedText === text, selection);
}

async function assertPreview(page, state, content) {
  const preview = page.locator("#aiTargetPreview");
  await page.waitForFunction((expected) => document.querySelector("#aiTargetPreview").dataset.state === expected, state);
  if (content !== undefined) assert.equal(await preview.textContent(), content);
}

async function exercise(engine, origin) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    const sent = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === "/api/chat") {
        sent.push(route.request().postDataJSON());
        return route.fulfill({
          contentType: "application/x-ndjson",
          body: JSON.stringify({ message: { content: "fixture response" }, done: true }) + "\n"
        });
      }
      if (url.origin === origin) return route.continue();
      if (url.hostname === "cdn.jsdelivr.net") {
        return route.fulfill({ contentType: url.pathname.endsWith(".css") ? "text/css" : "application/javascript", body: "" });
      }
      errors.push("Unexpected external request: " + url.origin);
      return route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem("memo-nexus-local-ai-settings", JSON.stringify({
        enabled: true, provider: "ollama", baseUrl: location.origin, selectedModel: "fixture-selection"
      }));
    });
    await page.goto(origin);
    await page.locator("#appStartupGuard").waitFor({ state: "hidden" });
    await page.locator("#titleInput").fill(title);
    await page.locator("#editor").fill(body);
    await page.evaluate(() => flushSave());

    const expected = "AIに送信する選択文章（" + selection.length + "文字）\n元メモ：" + title + "\n\n" + selection;
    await selectText(page);
    await page.locator("#aiRobotBtn").click();
    await page.locator("#aiTargetSelect").selectOption("selected-text");
    await assertPreview(page, "ready", expected);
    await page.locator("#aiInstructionInput").fill("架空の質問");
    await page.locator("#aiSendBtn").click();
    await page.waitForFunction(() => document.querySelector("#aiGenerationStatus").dataset.state === "completed");
    assert.equal(sent.length, 1);
    const refs = sent[0].messages.filter(({ content }) => content.includes("参照種別: selected-text"));
    assert.equal(refs.length, 1);
    assert.equal(refs[0].content.split("参照本文:\n").at(-1), selection);
    assert.match(refs[0].content, /メモタイトル: 選択元の架空メモ/);
    assert.ok(sent[0].messages.every(({ content }) => !content.includes("送らない")));

    await page.locator("#editor").fill(body + " 一時編集");
    await page.locator("#editor").fill(body);
    await assertPreview(page, "stale");
    await page.locator("#aiSendBtn").click();
    await page.waitForFunction(() => document.querySelector("#aiGenerationStatus").dataset.state === "error");
    assert.equal(sent.length, 1, "editing and restoring the text must not revive an old selection");
    await selectText(page);
    await page.locator("#aiTargetSelect").selectOption("none");
    await page.locator("#aiTargetSelect").selectOption("selected-text");
    await assertPreview(page, "ready", expected);

    await page.locator("#closeAiPanelBtn").click();
    await selectText(page);
    await page.locator("#featurePaletteToggle").click();
    await page.locator("#aiSendSelectionBtn").click();
    await assertPreview(page, "ready", expected);
    await page.evaluate(() => {
      const original = flushSave;
      flushSave = () => new Promise((resolve) => {
        window.releaseAiSelectionSave = () => {
          flushSave = original;
          resolve();
        };
      });
    });
    await page.locator("#aiSendBtn").click();
    await page.waitForFunction(() => Boolean(window.releaseAiSelectionSave));
    await page.locator("#titleInput").fill("保存待ちの間に改名");
    await page.evaluate(() => window.releaseAiSelectionSave());
    await page.waitForFunction(() => document.querySelector("#aiGenerationStatus").textContent.includes("保存中に"));
    await assertPreview(page, "stale");
    assert.equal(sent.length, 1, "a selection invalidated during the save must not be sent");

    await page.locator("#titleInput").fill(title);
    await page.evaluate(() => flushSave());
    await page.locator("#closeAiPanelBtn").click();
    await selectText(page);
    await page.locator("#featurePaletteToggle").click();
    await page.locator("#aiSendSelectionBtn").click();
    await assertPreview(page, "ready", expected);
    await page.evaluate(async () => {
      const source = currentId;
      const other = await createNote("別の架空メモ", editor.value);
      notes = await getAllNotes();
      openNote(other.id);
      openNote(source);
    });
    await assertPreview(page, "stale");
    await page.locator("#aiSendBtn").click();
    await page.waitForFunction(() => document.querySelector("#aiGenerationStatus").dataset.state === "error");
    assert.equal(sent.length, 1, "switching away and back must not revive an old selection");
    assert.deepEqual(errors, []);
    console.log(engine.name() + ": reference and palette entry, exact payload, edit, pending save, note switch PASS");
  } finally {
    await browser.close();
  }
}

async function main() {
  const server = http.createServer(async (request, response) => {
    const name = new URL(request.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return response.writeHead(403).end();
    try {
      const content = await readFile(file);
      response.writeHead(200, { "Content-Type": (mime[path.extname(file)] || "application/octet-stream") + "; charset=utf-8" });
      response.end(content);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    for (const engine of [chromium, webkit]) await exercise(engine, origin);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
