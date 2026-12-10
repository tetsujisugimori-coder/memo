"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { chromium } = require("playwright-offline");
const { createServer, openApp, saved } = require("./note-conflict-test-support.cjs");

const versions = {
  "472": [process.env.MEMO_COMPAT_472, "2b53f2a64eacae9cd2a011822dd26da9e1f75a59"],
  "473": [process.env.MEMO_COMPAT_473, "71880357178a121e9f3a80d761d20e952a32d470"],
  main: [process.env.MEMO_COMPAT_MAIN, "4237b93735acb62e7e95934348119612c5188bce"],
  candidate: [__dirname, null],
};
const fixture = process.env.MEMO_COMPAT_FIXTURE;
const receipt = process.env.MEMO_COMPAT_RECEIPT;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const results = [];
const routes = new Map();
let current = "472";

async function changeNote(page, id, body) {
  await page.evaluate(async ({ id, body }) => {
    await openNote(id);
    editor.value = body;
    await saveCurrentNote();
  }, { id, body });
  await saved(page, id, body);
}

async function applyFixture(page, url) {
  await page.goto(url + "backup-workspace/index.html");
  await page.locator("#recovery-check-bundle").setInputFiles(fixture);
  await page.locator("#recovery-check-receipt").setInputFiles(receipt);
  await page.locator("#recovery-check-hash").fill(sha(await fs.readFile(receipt)));
  await page.locator("#recovery-check-minimum").fill("1");
  await page.locator("#recovery-check-run").click();
  await page.locator("#prepare-recovery").click();
  await page.locator("#checkpoint").click();
  await page.locator("#confirm").click();
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("復元完了"));
  await page.locator("#daily-trial-link a").click();
}

async function main() {
  assert.ok(fixture && receipt, "Use a fixed synthetic recovery bundle and its receipt.");
  const identities = {};
  for (const [name, [root, expected]] of Object.entries(versions)) {
    assert.ok(root, "Missing fixed checkout for " + name);
    const cwd = path.resolve(root);
    const identity = execFileSync("git", ["log", "-1", "--format=%H %T"], { cwd, encoding: "utf8" }).trim();
    if (expected) {
      assert.equal(identity.split(" ")[0], expected);
      assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd, encoding: "utf8" }).trim(), "");
    }
    identities[name] = identity;
    routes.set(name, createServer(cwd, { dailyTrial: true }).listeners("request")[0]);
  }
  const server = http.createServer((req, res) => routes.get(current)(req, res));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const root = "http://127.0.0.1:" + server.address().port + "/";
  const trial = root + "__memo_daily_trial__/";
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    await openApp(page, trial);
    const dbVersion = () => page.evaluate(() => db.version);
    assert.equal(await dbVersion(), 8);
    results.push({ condition: "actual #472 opens its isolated format 8", result: "PASS" });

    current = "candidate";
    await applyFixture(page, trial);
    const switchBank = async () => {
      await page.locator("#prepare").click();
      await page.locator("#approve").check();
      await page.locator("#apply").click();
      await page.waitForFunction(() => document.querySelector("#state").textContent.includes("反映と読戻しが完了"));
      return page.evaluate(() => localStorage.getItem(MemoNexusDailyTrial.pointerKey));
    };
    const previous = await switchBank();
    const latest = await switchBank();
    const ledgers = [previous, latest].map(JSON.parse);
    assert.notEqual(ledgers[0].bank, ledgers[1].bank);
    await openApp(page, trial);
    assert.equal(await dbVersion(), 8);
    const note = await page.evaluate(() => notes.find((row) => !row.deletedAt && row.body && row.id).id);
    await changeNote(page, note, "AQ-BB current trial text");
    results.push({ condition: "actual #472 to candidate using the same profile, then new save", result: "PASS" });

    await page.evaluate((raw) => localStorage.setItem(MemoNexusDailyTrial.pointerKey, raw), previous);
    for (const label of ["candidate", "473"]) {
      current = label;
      await page.goto(trial);
      await page.waitForFunction(() => document.querySelector("#appStartupMessage").textContent.includes("隔離履歴と一致しません"));
      assert.equal(await page.evaluate(() => Boolean(db)), false);
      results.push({ condition: label + " holds on stale local record", result: "PASS" });
    }
    current = "472";
    await openApp(page, trial);
    assert.equal(await dbVersion(), 8);
    assert.equal(await page.evaluate(() => db.name), ledgers[0].bank);
    await changeNote(page, note, "AQ-BB stale bank written by unmodified #472");
    current = "candidate";
    await page.goto(trial + "backup-workspace/trial-rescue.html");
    const values = await page.evaluate(async ({ ledgers, note }) => {
      const { inspectBank } = await import("./trial-rescue.js");
      const bodies = [];
      for (const { bank } of ledgers)
        bodies.push((await inspectBank(bank)).state.notes.find((row) => row.id === note)?.body);
      return bodies;
    }, { ledgers, note });
    assert.deepEqual(values, ["AQ-BB stale bank written by unmodified #472", "AQ-BB current trial text"]);
    results.push({ condition: "unmodified #472 reopens and writes previous bank on same profile", result: "UNSAFE_CONFIRMED" });

    const regular = await browser.newContext({ serviceWorkers: "block" });
    const other = await regular.newPage();
    await openApp(other, root);
    assert.equal(await other.evaluate(() => db.version), 8);
    current = "main";
    await other.goto(root);
    await other.waitForFunction(() => !document.querySelector("#appStartupReloadBtn").hidden);
    assert.equal(await other.evaluate(() => Boolean(db)), false);
    results.push({ condition: "actual main format 7 sees standard format 8 on isolated same profile", result: "BLOCKED_BY_BROWSER" });
    const clean = await browser.newContext({ serviceWorkers: "block" });
    await openApp(await clean.newPage(), root);
    assert.equal(await clean.pages()[0].evaluate(() => db.version), 7);
    results.push({ condition: "actual main format 7 on separate browser profile", result: "PASS" });
    console.log(JSON.stringify({ identities, fixtureSha256: sha(await fs.readFile(fixture)), browser: browser.version(),
      cacheScope: "Service Worker disabled for actual source comparison; use offline-update.e2e.cjs for cache controls", results }, null, 2));
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
main().catch((error) => { console.error(error); console.error(JSON.stringify(results)); process.exitCode = 1; });
