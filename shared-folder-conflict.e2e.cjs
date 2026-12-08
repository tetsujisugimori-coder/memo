"use strict";
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {chromium} = require("playwright");
const {createServer, openApp} = require("./note-conflict-test-support.cjs");

const oldHead = "4237b93735acb62e7e95934348119612c5188bce";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

// Two persistent profiles generate actual product output. A local directory models
// sync delivery in a specified order; the delivery step has no product locks.
async function run() {
  const area = await fs.mkdtemp(path.join(path.resolve(process.argv[2] || os.tmpdir()), "bu-"));
  const oldSite = path.join(area, "legacy");
  await fs.mkdir(oldSite);
  const tar = path.join(area, "legacy.tar");
  execFileSync("git", ["archive", "--format=tar", "--output=" + tar, oldHead, "--",
    "*.js", "*.css", "*.html", "*.json"], {cwd:__dirname});
  execFileSync("tar", ["-xf", tar, "-C", oldSite]);
  const contexts = [], servers = [];
  async function participant(label, site) {
    const server = createServer(site);
    servers.push(server);
    await new Promise(ok => server.listen(0, "127.0.0.1", ok));
    const origin = "http://127.0.0.1:" + server.address().port;
    const ctx = await chromium.launchPersistentContext(path.join(area, label), {
      ...(process.env.MEMO_BU_BROWSER === "chromium" ? {} : {channel:"msedge", chromiumSandbox:true}),
      serviceWorkers:"block"
    });
    contexts.push(ctx);
    await ctx.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = ctx.pages()[0];
    await openApp(page, origin);
    await page.waitForFunction(() => localSaveConfigVerified);
    return page;
  }
  async function output(page, version, text) {
    return page.evaluate(async ({version,text}) => {
      if (db.version !== version) throw Error("Unexpected product DB version");
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle("editable", {create:true});
      window.showDirectoryPicker = async () => folder;
      if (!await selectLocalSaveFolder()) throw Error("OPFS selection failed");
      await createNote("Shared fixture", text, {id:"bu-shared-fixture"});
      if (!await saveLocalWorkspaceNow("bu-shared-fixture")) throw Error("Product save failed");
      const files = [];
      async function visit(dir, prefix) {
        for await (const [name, h] of dir.entries()) {
          if (h.kind === "directory") await visit(h, prefix + name + "/");
          else files.push({name:prefix + name, bytes:[...new Uint8Array(await (await h.getFile()).arrayBuffer())]});
        }
      }
      await visit(folder, "");
      return files;
    }, {version,text});
  }
  const report = {oldHead, start:new Date().toISOString(), transport:"ordered local directory copies between OPFS partitions"};
  try {
    const old = await participant("profile-v7", oldSite);
    const current = await participant("profile-v8", __dirname);
    const stale = await output(old, 7, "old fixture body");
    const latest = await output(current, 8, "new fixture body");
    const shared = path.join(area, "shared");
    await fs.mkdir(shared);
    async function deliver(rows, destination) {
      for (const {name,bytes} of rows) {
        const out = path.resolve(destination, name);
        assert.ok(out.startsWith(destination + path.sep));
        await fs.mkdir(path.dirname(out), {recursive:true});
        await fs.writeFile(out, Buffer.from(bytes));
      }
    }
    const findNote = (rows, body) => rows.find(row => row.name.endsWith(".md") && Buffer.from(row.bytes).includes(body));
    const newer = findNote(latest, "new fixture body"), older = findNote(stale, "old fixture body");
    assert.ok(newer && older);
    assert.equal(newer.name, older.name);
    const pathOnDisk = path.join(shared, newer.name);
    await deliver(latest, shared);
    const before = await fs.readFile(pathOnDisk);
    assert.deepEqual(before, Buffer.from(newer.bytes));
    await deliver(stale, shared);
    const after = await fs.readFile(pathOnDisk);
    assert.deepEqual(after, Buffer.from(older.bytes));
    assert.notEqual(sha(after), sha(before));
    await fs.writeFile(path.join(area, "v8-output.json"), JSON.stringify(latest), {flag:"wx"});
    await fs.writeFile(path.join(area, "v7-output.json"), JSON.stringify(stale), {flag:"wx"});
    report.lateWrite = {before:sha(before), after:sha(after), oldFiles:stale.length, newFiles:latest.length};
    // Deliver one actual late file to a fresh generation after its successful readback.
    const check = await current.evaluate(async oldBytes => {
      const api = MemoNexusLocalGeneration, store = LOCAL_CONFIG_STORE_NAME;
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle("generation", {create:true});
      const files = await buildPortableBackupZipFiles();
      await api.save(db, store, folder, files, MAX_IMPORT_ZIP_BYTES);
      const verify = () => api.verifySelected(db, store, folder);
      const good = await verify();
      const generation = await folder.getDirectoryHandle((await folder.keys().next()).value);
      await localFs.writeFile(generation, "part-00001.bin", new Uint8Array(oldBytes));
      const changed = await verify();
      const kept = await (await generation.getFileHandle("part-00001.bin")).getFile();
      let retryRejected = false;
      try { await api.save(db, store, folder, files, MAX_IMPORT_ZIP_BYTES); }
      catch { retryRejected = true; }
      return {before:good.status, after:changed.status, offered:changed.files?.length || 0,
        retryRejected, deliveredBytes:[...new Uint8Array(await kept.arrayBuffer())]};
    }, [...after]);
    assert.deepEqual(check.deliveredBytes, [...after]);
    delete check.deliveredBytes;
    assert.deepEqual(check, {before:"completed", after:"external-change", offered:0, retryRejected:true});
    Object.assign(report, {generation:check, browser:contexts[0].browser().version(), status:"PASS"});
  } catch (e) {
    report.status = "FAIL";
    report.error = e.stack;
    throw e;
  } finally {
    await Promise.allSettled(contexts.map(ctx => ctx.close()));
    for (const server of servers) { server.closeAllConnections(); await new Promise(ok => server.close(ok)); }
    report.end = new Date().toISOString();
    await fs.writeFile(path.join(area, "bu.json"), JSON.stringify(report, null, 2), {flag:"wx"});
    console.log(JSON.stringify(report));
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
