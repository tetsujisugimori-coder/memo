"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const pw = require("playwright");
const { createServer } = require("./note-conflict-test-support.cjs");

const [engine, sourcePath, legacyPath] = process.argv.slice(2);
const checks = [];
const server = createServer(__dirname);
const contexts = new Set();
let tmp;
const hash = (file) => createHash("sha256").update(file).digest("hex");
const fixtureNote = "bw-cb-synthetic-note";

function observed(name, data = {}) {
  checks.push(name);
  console.log(JSON.stringify({ result: "PASS", engine, name, ...data }));
}

async function value(page, button, expression) {
  await page.locator(button).click();
  await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector("#status").textContent) ||
    document.querySelector("#status").textContent.startsWith("停止："), expression);
  const status = (await page.locator("#status").textContent()).trim();
  assert.match(status, new RegExp(expression), button);
  return status.split(" ").at(-1);
}

async function evaluate(page, body, props = {}) {
  return page.evaluate(async ({ body, props }) => {
    // This evaluator is fed only local test functions defined in this script.
    const store = await import("/sync-workspace/storage.js");
    const protocol = await import("/sync-workspace/protocol.js");
    const archive = await import("/backup-workspace/archive.js");
    const db = await store.openSync();
    const blob = (base64) => new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]);
    const wire = async (value) => {
      const data = new Uint8Array(await value.arrayBuffer());
      let binary = "";
      for (let i = 0; i < data.length; i += 16384) binary += String.fromCharCode(...data.subarray(i, i + 16384));
      return btoa(binary);
    };
    try {
      return await (new Function(`return (${body})`)())({ store, protocol, archive, db, blob, wire, ...props });
    } catch (error) {
      return { error: error.code || error.name, message: error.message };
    } finally {
      db.close();
    }
  }, { body: body.toString(), props });
}

const read = (page) => evaluate(page, async ({ store, db, name }) => {
  const { meta, packet } = await store.currentSync(db);
  return {
    head: meta.head, generation: meta.generation, hold: meta.hold, positions: meta.positions,
    receipts: meta.receipts, counts: packet?.snapshot.manifest.counts,
    inventory: packet?.snapshot.manifest.inventory,
    trash: packet?.snapshot.state.notes.filter((row) => row.deletedAt != null).length,
    fixtureCollections: packet?.snapshot.state.collections.filter((row) => row.id.startsWith("fixture-col-")).length,
    body: packet?.snapshot.state.notes.find((row) => row.id === name)?.body ?? null,
    deleted: packet?.snapshot.state["note-tombstones"].filter((row) => row.noteId === name).length,
    normalDb: (await indexedDB.databases()).some((entry) => entry.name === "memo-nexus"),
  };
}, { name: fixtureNote });

const exportHead = (page) => evaluate(page, async ({ store, db, wire }) => wire((await store.currentSync(db)).file));
const receive = (page, data) => evaluate(page, ({ store, db, blob, data }) => store.receivePacket(db, blob(data)), { data });
const mutate = (page, kind) => evaluate(page, async ({ store, db, name, kind }) => {
  const { meta } = await store.currentSync(db);
  return store.publishChange(db, meta.head, (state) => {
    const time = Date.UTC(2000, 0, 1);
    if (kind === "new") {
      state.notes.push({ id: name, body: "initial", title: "synthetic-sync-fixture", collectionId: state.collections[0].id,
        tags: [], revision: 0, createdAt: time, updatedAt: time });
    } else if (kind === "delete") {
      state.notes = state.notes.filter((note) => note.id !== name);
      state["note-tombstones"].push({ noteId: name, deletionId: crypto.randomUUID(), deletedAt: time, schemaVersion: 1 });
    } else {
      const row = state.notes.find((note) => note.id === name);
      row.body = kind;
      row.updatedAt = time - 3600000 * (kind === "east" ? 1 : 12);
      row.revision++;
      if (kind === "trash") row.deletedAt = time;
    }
  });
}, { name: fixtureNote, kind });

async function main() {
  assert.ok(["edge", "chromium", "webkit"].includes(engine) && sourcePath && legacyPath);
  const source = await fs.readFile(sourcePath);
  const oldOutput = JSON.parse(await fs.readFile(legacyPath, "utf8"));
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mn-bw-cb-"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/sync-workspace/index.html`;
  async function profile(name) {
    const browser = engine === "edge" ? pw.chromium : pw[engine];
    const context = await browser.launchPersistentContext(path.join(tmp, name), {
      headless: true, acceptDownloads: true,
      ...(engine === "edge" ? { channel: "msedge", chromiumSandbox: true } : {}),
    });
    contexts.add(context);
    await context.route((target) => target.origin !== new URL(url).origin, (route) => route.abort());
    const page = context.pages()[0];
    await page.goto(url, { waitUntil: "domcontentloaded" });
    return [context, page];
  }

  const [ctxA, a] = await profile("a");
  let [ctxB, b] = await profile("b");
  await value(b, "#identity", "公開情報を表示しました");
  await a.locator("#members").fill(await b.locator("#identity-value").textContent());
  await value(a, "#make-policy", "集合設定とSHA-256");
  const policy = await a.locator("#policy").inputValue();
  const digest = await a.locator("#policy-sha").inputValue();
  await value(a, "#configure", "参加設定を固定しました");
  await a.locator("#initial").setInputFiles({ name: "fixture.mnbackup", mimeType: "application/octet-stream", buffer: source });
  await a.locator("#initial-sha").fill(hash(source));
  const genesis = await value(a, "#start", "^committed ");
  const download = a.waitForEvent("download");
  await a.locator("#export").click();
  const genesisFile = path.join(tmp, "genesis.mnsync");
  await (await download).saveAs(genesisFile);
  const genesisBytes = await fs.readFile(genesisFile);
  async function preserve(name, value) {
    if (process.env.MEMO_BW_EVIDENCE) {
      await fs.writeFile(path.join(process.env.MEMO_BW_EVIDENCE, `${engine}-${name}.mnsync`),
        typeof value === "string" ? Buffer.from(value, "base64") : value, { flag: "wx" });
    }
  }
  await preserve("genesis", genesisBytes);
  await b.locator("#policy").fill(policy);
  await b.locator("#policy-sha").fill(digest);
  await b.locator("#genesis").fill(genesis);
  await value(b, "#configure", "参加設定を固定しました");
  await b.locator("#incoming").setInputFiles(genesisFile);
  await value(b, "#preview", "受信候補を検証しました");
  assert.equal(JSON.parse(await b.locator("#preview-value").textContent()).status, "ready");
  assert.equal((await read(b)).head, null);
  assert.equal(await value(b, "#receive", "^committed "), genesis);
  observed("pinned genesis preview then explicit A-to-B delivery", { wireSha256: hash(genesisBytes), sourceSha256: hash(source) });

  const original = await evaluate(a, async ({ archive, blob, source }) => (await archive.decode(blob(source))).manifest.inventory,
    { source: source.toString("base64") });
  assert.equal(original.length, 85);
  const before = await read(b);
  assert.deepEqual(before.counts, { notes: 659, collections: 32, attachments: 77, tags: 11,
    "note-tombstones": 1, "note-conflicts": 0, drafts: 0 });
  assert.equal(before.trash, 67);
  assert.equal(before.fixtureCollections, 26);
  assert.deepEqual(before.inventory, original);
  assert.equal(before.normalDb, false);
  await ctxB.close();
  contexts.delete(ctxB);
  // Copy only the closed synthetic profile. The test never exports its private key.
  await fs.cp(path.join(tmp, "b"), path.join(tmp, "clone-one"), { recursive: true });
  await fs.cp(path.join(tmp, "b"), path.join(tmp, "clone-two"), { recursive: true });
  [ctxB, b] = await profile("b");
  assert.deepEqual(await read(b), before);
  observed("persistent profile restart with full payload inventory", { payloads: 85, trash: 67, fixtureCollections: 26, counts: before.counts });

  const deniedLegacy = [];
  for (const row of oldOutput) {
    const bytes = Buffer.from(row.bytes);
    const rejected = await receive(b, bytes.toString("base64"));
    assert.match(rejected.status, /^(foreign-format|invalid-packet|invalid-size)$/);
    assert.equal(rejected.id, hash(bytes));
    deniedLegacy.push(rejected.id);
  }
  assert.deepEqual(await read(b), before);
  observed("actual v7 exported payloads rejected without rollback", { attempts: deniedLegacy.length });

  const secondReceipt = await mutate(a, "new");
  assert.equal(secondReceipt.status, "committed", JSON.stringify(secondReceipt));
  const second = await exportHead(a);
  assert.equal((await mutate(a, "east")).status, "committed");
  const third = await exportHead(a);
  const replaced = await evaluate(b, async ({ store, db, blob, shown, selected }) => {
    const info = await store.previewPacket(db, blob(shown));
    return store.receivePacket(db, blob(selected), info.head, info.wire);
  }, { shown: third, selected: second });
  assert.equal(replaced.error, "preview-input-changed");
  observed("selected packet cannot be replaced between preview and confirmation");
  assert.equal((await receive(b, third)).status, "generation-gap");
  assert.deepEqual(await read(b), before);
  await a.locator("#history-id").fill(secondReceipt.id);
  const pastDownload = a.waitForEvent("download");
  await value(a, "#export-history", "^世代 2 の原物");
  assert.deepEqual(await fs.readFile(await (await pastDownload).path()), Buffer.from(second, "base64"));
  assert.equal((await receive(b, second)).status, "committed");
  assert.equal((await receive(b, third)).status, "committed");
  assert.equal((await receive(b, third)).status, "duplicate");
  assert.equal((await receive(b, second)).status, "duplicate");
  assert.equal((await read(b)).body, "east");
  observed("offline profile catches up in parent order and suppresses replay", { gaps: 1, duplicates: 2 });

  assert.equal((await mutate(b, "west")).status, "committed");
  const fourth = await exportHead(b);
  const beforeDisconnect = await read(a);
  await ctxA.setOffline(true);
  assert.equal(await a.evaluate(() => navigator.onLine), false);
  await ctxA.setOffline(false);
  assert.deepEqual(await read(a), beforeDisconnect);
  observed("simulated network disconnection leaves the prior committed head after reconnect");
  const partial = Buffer.from(fourth, "base64").subarray(0, -32);
  const partialResult = await receive(a, partial.toString("base64"));
  assert.equal(partialResult.status, "payload-mismatch", JSON.stringify(partialResult));
  assert.equal((await read(a)).body, "east");
  const substituted = Buffer.from(fourth, "base64");
  substituted[substituted.length - 1] ^= 1;
  assert.equal((await receive(a, substituted.toString("base64"))).status, "payload-mismatch");
  assert.equal((await receive(a, fourth)).status, "committed");
  assert.equal((await read(a)).body, "west");
  observed("B-to-A delivery with older edit clock; truncated and altered bytes blocked", { damaged: 2 });

  assert.equal((await mutate(a, "trash")).status, "committed");
  const fifth = await exportHead(a);
  await b.locator("#incoming").setInputFiles({ name: "fixture.mnsync", mimeType: "application/octet-stream", buffer: Buffer.from(fifth, "base64") });
  await value(b, "#preview", "受信候補を検証しました");
  await b.reload();
  assert.equal(await b.locator("#receive").isDisabled(), true);
  assert.equal((await read(b)).generation, 4);
  const abort = await evaluate(b, async ({ store, db, blob, data }) => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args);
      if (this.name === "sequences") request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    try { return await store.receivePacket(db, blob(data)); }
    finally { IDBObjectStore.prototype.add = add; }
  }, { data: fifth });
  assert.equal(abort.error, "transaction-aborted", JSON.stringify(abort));
  assert.equal((await read(b)).generation, 4);
  assert.equal((await receive(b, fifth)).status, "committed");
  observed("navigation cancels preview and injected transaction abort leaves prior generation restartable");

  assert.equal((await mutate(b, "delete")).status, "committed");
  const sixth = await exportHead(b);
  await preserve("before-fork", sixth);
  assert.equal((await receive(a, sixth)).status, "committed");
  assert.equal((await read(a)).deleted, 1);
  assert.equal((await read(a)).body, null);
  const forbidden = await evaluate(a, async ({ store, protocol, db, name, wire, blob, previous }) => {
    const { meta, packet } = await store.currentSync(db);
    const policy = await protocol.readPolicy(meta.policy);
    const older = await protocol.inspectPacket(policy, blob(previous));
    assertFixture(older.snapshot.state.notes.some((row) => row.id === name));
    const file = await protocol.createPacket(policy, await store.localIdentity(db), meta, older.snapshot.state, packet.snapshot.manifest.coverage);
    return wire(file);
    function assertFixture(ok) { if (!ok) throw new Error("old note fixture missing"); }
  }, { previous: fifth, name: fixtureNote });
  assert.equal((await receive(b, forbidden)).status, "deletion-history-changed");
  assert.equal((await read(b)).deleted, 1);
  assert.equal((await read(b)).body, null);
  observed("complete deletion retained against an otherwise signed old snapshot");

  const committed = await read(b);
  const corrupted = await evaluate(b, async ({ store, db, id }) => {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("events", "readwrite");
      tx.objectStore("events").put({ file: new Blob(["broken"]) }, id);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    return store.currentSync(db);
  }, { id: committed.head });
  assert.equal(corrupted.error, "committed-external-change");
  const repair = (data) => evaluate(b, ({ store, db, blob, data, id }) => store.repairActive(db, blob(data), id), { data, id: committed.head });
  assert.equal((await repair(fifth)).error, "ledger-mismatch");
  assert.equal((await repair(sixth)).status, "repaired");
  assert.deepEqual(await read(b), committed);
  observed("committed byte corruption detected; exact generation repair confirmed");

  const skipped = await evaluate(a, async ({ store, protocol, db, wire }) => {
    const { meta, packet } = await store.currentSync(db);
    const own = await store.localIdentity(db);
    meta.positions[own.device]++;
    return wire(await protocol.createPacket(await protocol.readPolicy(meta.policy), own, meta,
      packet.snapshot.state, packet.snapshot.manifest.coverage));
  });
  assert.equal((await receive(b, skipped)).status, "sequence-gap");
  assert.deepEqual(await read(b), committed);
  observed("signed device sequence gap does not advance head");

  assert.equal((await mutate(a, "new")).error, "Error");
  const forkNote = (page, text) => evaluate(page, async ({ store, db, text }) => {
    const { meta } = await store.currentSync(db);
    return store.publishChange(db, meta.head, (state) => { state.notes.find((row) => row.deletedAt == null).body += text; });
  }, { text });
  assert.equal((await forkNote(a, " A")).status, "committed");
  assert.equal((await forkNote(b, " B")).status, "committed");
  const aFork = await exportHead(a);
  const bFork = await exportHead(b);
  await preserve("branch-a", aFork);
  await preserve("branch-b", bFork);
  const heldA = await receive(a, bFork);
  const heldB = await receive(b, aFork);
  assert.equal(heldA.status, "fork");
  assert.equal(heldB.status, "fork");
  for (const [page, held, other] of [[a, heldA, bFork], [b, heldB, aFork]]) {
    const originalWire = await evaluate(page, async ({ store, db, id, wire }) => wire((await store.readHeldPacket(db, id)).file), { id: held.id });
    assert.equal(originalWire, other);
    assert.equal((await read(page)).hold, true);
    assert.equal((await forkNote(page, "more")).error, "held");
    assert.equal((await read(page)).normalDb, false);
  }
  observed("both concurrent bodies kept byte-for-byte on hold", { branches: 2, normalDb: 0 });

  const collision = await evaluate(a, async ({ store, protocol, db, wire }) => {
    const { meta, packet } = await store.currentSync(db);
    const own = await store.localIdentity(db);
    meta.positions[own.device] = 1;
    return wire(await protocol.createPacket(await protocol.readPolicy(meta.policy), own, meta,
      packet.snapshot.state, packet.snapshot.manifest.coverage));
  });
  assert.equal((await receive(b, collision)).status, "device-sequence-collision");
  observed("different signed packet reusing the same device sequence is isolated");

  const bHead = await read(b);
  const changeIndex = (packet, index) => evaluate(b, async ({ store, protocol, db, blob, packet, index }) => {
    const { meta } = await store.currentSync(db).catch(async () => {
      const tx = db.transaction("control");
      const get = tx.objectStore("control").get("state");
      return { meta: await new Promise((resolve, reject) => {
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      }) };
    });
    const policy = await protocol.readPolicy(meta.policy);
    const { event, id } = await protocol.inspectPacket(policy, blob(packet));
    return new Promise((resolve, reject) => {
      const tx = db.transaction("sequences", "readwrite");
      tx.objectStore("sequences").put(index ?? id, [event.device, event.sequence]);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error);
    });
  }, { packet, index });
  assert.equal(await changeIndex(bFork, secondReceipt.id), true);
  assert.equal((await read(b)).error, "ledger-mismatch");
  assert.equal(await changeIndex(bFork, null), true);
  assert.equal(await changeIndex(second, bHead.head), true);
  assert.equal((await receive(b, second)).error, "ledger-mismatch");
  assert.equal(await changeIndex(second, null), true);
  assert.equal((await receive(b, second)).status, "duplicate");
  observed("active and historical index corruption rejected even with counts unchanged", { attempts: 2 });

  const missing = await evaluate(b, async ({ store, db }) => {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("sequences", "readwrite");
      tx.objectStore("sequences").clear();
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    return store.currentSync(db);
  });
  assert.equal(missing.error, "ledger-missing");
  assert.equal((await receive(b, aFork)).error, "ledger-missing");
  observed("missing sequence ledger blocks read and receipt");
  const [cloneOne, one] = await profile("clone-one");
  const [cloneTwo, two] = await profile("clone-two");
  const publicPoint = (page) => evaluate(page, async ({ store, db }) => (await store.localIdentity(db)).publicPoint);
  assert.equal(await publicPoint(one), await publicPoint(two));
  assert.equal((await read(one)).head, genesis);
  assert.equal((await read(two)).head, genesis);
  const cloneResults = await Promise.all([forkNote(one, " clone one"), forkNote(two, " clone two")]);
  assert.deepEqual(cloneResults.map((result) => result.status), ["committed", "committed"]);
  const firstWire = await exportHead(one);
  const secondWire = await exportHead(two);
  assert.notEqual(firstWire, secondWire);
  const rejectedClone = await receive(one, secondWire);
  assert.equal(rejectedClone.status, "device-sequence-collision");
  assert.equal((await read(one)).head, cloneResults[0].id);
  assert.equal((await read(one)).hold, true);
  const heldClone = await evaluate(one, async ({ store, db, wire, id }) =>
    wire((await store.readHeldPacket(db, id)).file), { id: rejectedClone.id });
  assert.equal(heldClone, secondWire);
  await preserve("cloned-device-first", firstWire);
  await preserve("cloned-device-conflict", secondWire);
  for (const context of [cloneOne, cloneTwo]) {
    await context.close();
    contexts.delete(context);
  }
  observed("copied profile uses the same device identity; conflicting deliveries stop on collision");

  console.log(JSON.stringify({ result: "PASS", engine, checks, genesis, sourceSha256: hash(source) }));
}

main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
  if (!process.env.MEMO_BW_EVIDENCE) return;
  const pages = [...contexts].flatMap((context) => context.pages());
  await Promise.allSettled(pages.map((page, index) => page.screenshot({
    path: path.join(process.env.MEMO_BW_EVIDENCE, `${engine}-failure-${index}.png`),
    timeout: 3000,
  })));
}).finally(async () => {
  await Promise.allSettled([...contexts].map((context) => context.close()));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (tmp) await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 });
});
