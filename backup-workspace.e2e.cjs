"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { createHash } = require("node:crypto");
const { createServer, openApp } = require("./note-conflict-test-support.cjs");
const pw = require("playwright");
const engine = process.argv[2] || "chromium",
  run = { engine, cases: [], started: new Date().toISOString() };
const server = createServer(__dirname),
  contexts = [];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function recoveryRecord(bytes) {
  const { codecFrom } = require("./research/memo-ah-complete-recovery/detached-commit.cjs");
  const codec = await codecFrom(__dirname);
  const { manifest: m, state, kind } = await codec.decode(new Blob([bytes]));
  assert.equal(kind, "complete");
  const jsonHash = (value) => hash(Buffer.from(JSON.stringify(value)));
  return Buffer.from(JSON.stringify({
    recordVersion: 1, status: "committed", sequence: 1, parentReceiptSha256: null,
    createdAt: new Date(1700000000000).toISOString(), archiveBytes: bytes.length,
    archiveSha256: hash(bytes),
    bundle: {
      generation: m.generation, version: m.version, schema: m.schema, appVersion: m.appVersion,
      counts: m.counts, inventory: m.inventory, inventorySha256: jsonHash(m.inventory),
      tombstonesSha256: jsonHash(state["note-tombstones"]), coverage: kind,
    },
  }));
}
async function main() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "MNBB-"));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  const workspace = origin + "/backup-workspace/index.html";
  async function profile(name, options = {}) {
    const ctx = await (
      engine === "edge" ? pw.chromium : pw[engine]
    ).launchPersistentContext(path.join(tmp, name), {
      headless: true,
      ...(engine === "edge"
        ? { channel: "msedge", chromiumSandbox: true }
        : {}),
      acceptDownloads: true,
      ...options,
    });
    contexts.push(ctx);
    return ctx;
  }
  const src = await profile("source"),
    page = src.pages()[0];
  await openApp(page, origin);
  await page.evaluate(async () => {
    const tx = db.transaction(
      [
        "notes",
        "attachments",
        "collections",
        "tags",
        "note-tombstones",
        "note-conflicts",
      ],
      "readwrite",
    );
    const add = (name, value) => tx.objectStore(name).add(value);
    const now = 1700000000000,
      base = {
        id: "bb-note",
        title: "架空",
        body: "source",
        tags: ["test"],
        revision: 7,
        collectionId: "bb-child",
        createdAt: now,
        updatedAt: now,
      };
    add("collections", { id: "bb-root", name: "Root", parentId: null });
    add("collections", { id: "bb-child", name: "Child", parentId: "bb-root" });
    add("tags", { id: "test", name: "test", color: "#123456" });
    add("notes", base);
    add("notes", { ...base, id: "bb-trash", title: "ごみ箱の対照", deletedAt: now + 1 });
    add("attachments", {
      id: "bb-asset",
      memoId: base.id,
      fileName: "sample.bin",
      mimeType: "application/octet-stream",
      size: 4,
      blob: new Blob([new Uint8Array([4, 2, 1, 9])], {
        type: "application/octet-stream",
      }),
    });
    add("note-tombstones", {
      noteId: "bb-deleted",
      deletionId: "delete-001",
      deletedAt: new Date(now).toISOString(),
      schemaVersion: 1,
    });
    for (const [index, [fileName, bytes]] of [
      ["sample.bin", [3, 1, 4, 9]], ["Sample.bin", [4, 2, 1, 0]],
      ["資料.bin", [5, 6]], ["empty.bin", []], ["CON", [1]],
    ].entries()) {
      add("attachments", {
        id: "bb-extra-" + index, memoId: base.id, fileName,
        mimeType: "application/octet-stream", size: bytes.length,
        blob: new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
      });
    }
    const records = MemoNexusNoteConflictStore.conflictRecords(
      { ...base, id: "bb-deleted", body: "draft from deleted memo" },
      null,
      null,
      "bb-rejection",
      "fixture",
    );
    add("note-conflicts", records.draft);
    add("note-conflicts", records.receipt);
    await new Promise((ok, no) => {
      tx.oncomplete = ok;
      tx.onabort = () => no(tx.error);
    });
    localStorage.setItem("memo-nexus-theme", "dark");
    localStorage.setItem("fixture-api-key", "never-include-this-fixture");
  });
  await page.goto(workspace);
  await page.evaluate(() =>
    localStorage.setItem(
      "memo-nexus-current-draft",
      JSON.stringify({ id: "unsaved", title: "raw", body: "unsaved special" }),
    ),
  );
  const normalHash = await page.evaluate(async () => {
    const { readSource } = await import("./storage.js");
    const p = await readSource(true, async () => true);
    return p.manifest.inventory;
  });
  async function capture() {
    const down = page.waitForEvent("download");
    await page.locator("#capture").click();
    const item = await down;
    const out = path.join(tmp, item.suggestedFilename());
    await item.saveAs(out);
    return {
      out,
      file: await fs.readFile(out),
      name: item.suggestedFilename(),
    };
  }
  await page.locator("#quiet").check();
  const other = await src.newPage();
  await other.goto(origin + "/storage-diagnostics.html");
  const partial = await capture();
  assert.match(partial.name, /memo-partial/);
  await other.close();
  const captured = await capture();
  assert.match(captured.name, /memo-complete/);
  assert.ok(!captured.file.includes(Buffer.from("never-include-this-fixture")));
  run.cases.push(
    "same-origin other tab yields partial; settled sole client yields complete",
  );
  const dest = await profile("destination"),
    view = dest.pages()[0];
  await view.goto(workspace);
  assert.equal(await view.locator("#file").count(), 0);
  assert.equal(await view.locator("#confirm").isDisabled(), true);
  const record = await recoveryRecord(captured.file);
  await view.locator("#recovery-check-bundle").setInputFiles(captured.out);
  await view.locator("#recovery-check-receipt").setInputFiles({
    name: "commit.json", mimeType: "application/json", buffer: record,
  });
  await view.locator("#recovery-check-hash").fill(hash(record));
  await view.locator("#recovery-check-minimum").fill("1");
  await view.locator("#recovery-check-run").click();
  await view.locator("#prepare-recovery").click();
  await view.locator("#recovery-check-minimum").fill("2");
  assert.equal(await view.locator("#checkpoint").isDisabled(), true);
  await view.locator("#recovery-check-minimum").fill("1");
  await view.locator("#recovery-check-run").click();
  await view.locator("#prepare-recovery").click();
  await view.waitForFunction(
    () => !document.querySelector("#checkpoint").disabled,
  );
  assert.equal(await view.locator("#confirm").isDisabled(), true);
  assert.match(await view.locator("#preview").innerText(), /完全バックアップ/);
  if (process.env.MEMO_RECOVERY_SCREENSHOTS) {
    for (const width of [1280, 390]) {
      await view.setViewportSize({ width, height: 900 });
      await view.locator("#recovery-check").screenshot({
        path: path.join(process.env.MEMO_RECOVERY_SCREENSHOTS, `${engine}-${width}-recovery.png`),
      });
    }
    await view.setViewportSize({ width: 1280, height: 900 });
  }
  const back = view.waitForEvent("download");
  await view.locator("#checkpoint").click();
  const backup = await back;
  const before = path.join(tmp, "before.mnbackup");
  await backup.saveAs(before);
  await view.locator("#confirm").click();
  await view.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("復元完了"),
  );
  assert.equal(
    await view.evaluate(async () =>
      (await indexedDB.databases()).some((d) => d.name === "memo-nexus"),
    ),
    false,
  );
  const observed = await view.evaluate(async () => {
    const api = await import("./storage.js"),
      db = await api.openWorkspace();
    try {
      const { state, id } = await api.currentWorkspace(db);
      const n = state.notes.find((n) => n.id === "bb-note");
      return {
        id,
        title: n.title,
        revision: n.revision,
        collection: n.collectionId,
        parent: state.collections.find((x) => x.id === n.collectionId).parentId,
        tags: n.tags,
        bytes: Array.from(
          new Uint8Array(
            await state.attachments
              .find((x) => x.id === "bb-asset")
              .blob.arrayBuffer(),
          ),
        ),
        deleted: state["note-tombstones"][0].noteId,
        conflicts: state["note-conflicts"].length,
        draft: state.drafts[0].body,
        theme: state.theme,
      };
    } finally {
      db.close();
    }
  });
  assert.deepEqual(
    { ...observed, id: null },
    {
      id: null,
      title: "架空",
      revision: 7,
      collection: "bb-child",
      parent: "bb-root",
      tags: ["test"],
      bytes: [4, 2, 1, 9],
      deleted: "bb-deleted",
      conflicts: 2,
      draft: "unsaved special",
      theme: "dark",
    },
  );
  run.cases.push(
    "complete snapshot; verified persistent checkpoint; materialized fresh-profile restore and readback",
  );
  const adverse = await view.evaluate(async ({ original, receipt, expectedHash }) => {
    const api = await import("./storage.js"),
      archive = await import("./archive.js"),
      db = await api.openWorkspace(),
      out = [];
    try {
      const initial = await api.currentWorkspace(db);
      const verified = {
        archive: new Blob([new Uint8Array(original)]),
        receiptFile: new Blob([new Uint8Array(receipt)]),
        expectedHash,
        minimum: 1,
      };
      const blocked = async (message, action) => {
        try {
          await action();
        } catch {
          if ((await api.currentWorkspace(db)).id !== initial.id)
            throw new Error("blocked recovery changed the active generation");
          out.push(message);
          return;
        }
        throw new Error(message + " was accepted");
      };
      await blocked("complete backup requires a verified record in storage", () =>
        api.previewRescue(db, verified.archive));
      const partialWithSameIds = await archive.encode(initial.state,
        { ...initial.coverage, ownerQuiescent: false }, "partial-adverse");
      await blocked("ordinary partial backup cannot restore original IDs", () =>
        api.previewRescue(db, partialWithSameIds));
      const oldSource = archive.emptyState();
      oldSource.collections = initial.state.collections;
      oldSource.tags = initial.state.tags;
      const deleted = { ...initial.state.notes.find(({ id }) => id === "bb-note"), id: "bb-deleted" };
      oldSource.notes = [deleted];
      await blocked("known deletion on destination prevents external rescue", () =>
        api.previewRescue(db, { row: { note: deleted }, sourceState: oldSource, origin: { format: "mnbackup-v1" } }));
      const previouslyRescued = { ...deleted, id: "rescue-export-id",
        rescueOrigin: { format: "mnbackup-v1", noteId: "intermediate-id", originalNoteId: "bb-deleted" } };
      await blocked("rescue export keeps the original deletion boundary", () =>
        api.previewRescue(db, { row: { note: previouslyRescued }, sourceState: { ...oldSource, notes: [previouslyRescued] },
          origin: { format: "mnbackup-v1" } }));
      const fakeDraft = { ...initial.state.drafts[0], body: "unrelated substituted draft" };
      await blocked("unrelated data cannot pose as a saved isolated draft", () =>
        api.previewRescue(db, { row: { draft: true, note: fakeDraft },
          sourceState: { ...oldSource, drafts: [fakeDraft] },
          origin: { format: "isolated-draft", generation: initial.id } }));
      await blocked("fabricated plan rejected", () =>
        api.commit(db, { checkpoint: "fabricated" }, true, verified));
      const noApproval = await api.previewVerifiedRecovery(db, verified);
      await blocked("cannot activate before staging", () => api.commit(db, noApproval, true, verified));
      await api.checkpoint(db, noApproval);
      await blocked("cannot activate before approval", () => api.commit(db, noApproval, false, verified));
      await blocked("cannot activate without rechecking", () => api.commit(db, noApproval, true));
      const wrongArchive = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, wrongArchive);
      const changed = new Uint8Array(original);
      changed[changed.length - 1] ^= 1;
      await blocked("backup substitution rejected at activation", () =>
        api.commit(db, wrongArchive, true, { ...verified, archive: new Blob([changed]) }));
      const wrongRecord = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, wrongRecord);
      const replacement = new Blob([JSON.stringify({
        ...JSON.parse(await verified.receiptFile.text()), createdAt: "2026-12-10T00:00:01Z",
      })]);
      await blocked("different valid record rejected after planning", async () =>
        api.commit(db, wrongRecord, true, {
          ...verified, receiptFile: replacement, expectedHash: await archive.sha(replacement),
        }));
      const generations = () => new Promise((resolve, reject) => {
        const request = db.transaction("generations").objectStore("generations").getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const priorGenerations = new Set(await generations());
      const racing = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, racing);
      const newGeneration = (await generations()).find((id) => !priorGenerations.has(id));
      let raced = false;
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (stores, mode, ...args) {
        if (!raced && this === db && mode === "readwrite" &&
            Array.isArray(stores) && stores.includes("generations") && stores.includes("control")) {
          raced = true;
          transaction.call(db, "generations", "readwrite").objectStore("generations").delete(newGeneration);
        }
        return transaction.call(this, stores, mode, ...args);
      };
      try {
        await blocked("staged generation disappeared before activation, previous generation retained", () =>
          api.commit(db, racing, true, verified));
      } finally {
        IDBDatabase.prototype.transaction = transaction;
      }
      if (!raced) throw new Error("the staging fault did not fire");
      const a = await api.previewVerifiedRecovery(db, verified),
        b = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, a);
      await api.checkpoint(db, b);
      await api.commit(db, a, true, verified);
      try {
        await api.commit(db, a, true, verified);
        throw new Error("plan applied twice");
      } catch (err) {
        if (err.message === "plan applied twice") throw err;
        out.push("already used plan rejected");
      }
      try {
        await api.commit(db, b, true, verified);
      } catch {
        out.push("stale target rejected");
      }
      const p = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, p);
      const tx = db.transaction("checkpoints", "readwrite");
      tx.objectStore("checkpoints").put(new Uint8Array([0]), p.checkpoint);
      await new Promise((ok) => (tx.oncomplete = ok));
      try {
        await api.commit(db, p, true, verified);
      } catch {
        out.push("damaged checkpoint rejected");
      }
      const old = archive.emptyState();
      old.collections = initial.state.collections;
      old.notes = [
        {
          id: "bb-deleted",
          body: "old body",
          title: "obsolete",
          tags: [],
          collectionId: "bb-root",
          createdAt: 1,
          updatedAt: 2,
          revision: 1,
        },
      ];
      const protectedMerge = await api.mergeProtected(initial.state, old);
      if (
        !protectedMerge.notes.some((n) => n.id === "bb-deleted") &&
        protectedMerge.drafts.some((d) => d.body === "old body")
      )
        out.push("old note held as a draft behind destination tombstone");
      const corrupt = new Uint8Array(original);
      corrupt[corrupt.length - 1] ^= 1;
      try {
        await api.previewVerifiedRecovery(db, { ...verified, archive: new Blob([corrupt]) });
      } catch {
        out.push("corrupt input rejected");
      }
      const interrupted = await api.previewVerifiedRecovery(db, verified);
      await api.checkpoint(db, interrupted);
      const originalGet = IDBObjectStore.prototype.get;
      let injected = false;
      IDBObjectStore.prototype.get = function (key) {
        if (
          !injected &&
          this.name === "control" &&
          String(key).startsWith("receipt:")
        ) {
          injected = true;
          throw new Error("synthetic post-commit read failure");
        }
        return originalGet.call(this, key);
      };
      try {
        await api.commit(db, interrupted, true, verified);
      } catch (err) {
        if (injected && err.message.includes("SAVE_UNKNOWN"))
          out.push("failed final readback remains unknown");
      } finally {
        IDBObjectStore.prototype.get = originalGet;
      }
      try {
        await api.exportActive(db);
        throw new Error("unconfirmed generation exported");
      } catch (err) {
        if (!err.message.includes("SAVE_UNKNOWN")) throw err;
        out.push("unconfirmed generation cannot be exported");
      }
      try {
        await api.previewVerifiedRecovery(db, verified);
      } catch (err) {
        if (err.message.includes("SAVE_UNKNOWN"))
          out.push("restart cannot clear missing readback");
      }
      await api.inspectAndConfirm(db);
      if ((await api.previewVerifiedRecovery(db, verified)).incoming.kind === "complete")
        out.push(
          "explicit receipt and content verification enables further restore",
        );
      const protectedState = await api.currentWorkspace(db);
      if (protectedState.state["note-conflicts"].length === 2)
        out.push("original conflict pair retained");
      const bad = structuredClone(old);
      bad.notes[0].accessToken = "forbidden fixture";
      try {
        await archive.encode(bad, initial.coverage, "bad");
      } catch {
        out.push("credential metadata rejected");
      }
      const large = archive.emptyState();
      large.notes = initial.state.notes;
      large.collections = initial.state.collections;
      large.tags = initial.state.tags;
      const data = new Uint8Array(16 * 1024 * 1024);
      data[0] = 11;
      data[data.length - 1] = 92;
      large.attachments = [
        {
          id: "large",
          memoId: "bb-note",
          fileName: "large.bin",
          mimeType: "application/octet-stream",
          size: data.length,
          blob: new Blob([data]),
        },
      ];
      const t = performance.now(),
        f = await archive.encode(large, initial.coverage, "large");
      const again = (await archive.decode(f)).state.attachments[0].blob;
      if ((await archive.sha(again)) !== (await archive.sha(data)))
        throw new Error("large hash");
      return {
        out,
        largeBytes: again.size,
        largeMs: Math.round(performance.now() - t),
      };
    } finally {
      db.close();
    }
  }, { original: [...captured.file], receipt: [...record], expectedHash: hash(record) });
  assert.equal(adverse.out.length, 23);
  run.cases.push(...adverse.out);
  run.large = adverse.largeMs;
  run.largeBytes = adverse.largeBytes;
  const after = await page.evaluate(
    async () =>
      (await (await import("./storage.js")).readSource(true, async () => true))
        .manifest.inventory,
  );
  assert.deepEqual(after, normalHash);
  run.cases.push("normal origin and all captured stores unchanged");
  const coherent = await page.evaluate(async () => {
    const api = await import("./storage.js"),
      archive = await import("./archive.js");
    const other = await new Promise((ok, no) => {
      const req = indexedDB.open("memo-nexus", 8);
      req.onsuccess = () => ok(req.result);
      req.onerror = () => no(req.error);
    });
    const cursor = IDBObjectStore.prototype.openCursor;
    let competing;
    IDBObjectStore.prototype.openCursor = function (...args) {
      const read = cursor.apply(this, args);
      if (!competing && this.name === "notes") {
        competing = new Promise((ok, no) => {
          const tx = other.transaction(["notes", "collections"], "readwrite"),
            notes = tx.objectStore("notes"),
            groups = tx.objectStore("collections");
          const note = notes.get("bb-note"),
            group = groups.get("bb-child");
          note.onsuccess = () =>
            notes.put({ ...note.result, title: "changed together" });
          group.onsuccess = () =>
            groups.put({ ...group.result, name: "changed together" });
          tx.oncomplete = ok;
          tx.onabort = () => no(tx.error);
        });
      }
      return read;
    };
    try {
      const p = await api.readSource(true, async () => true);
      await competing;
      const observed = (await archive.decode(p.file)).state;
      const next = (
        await archive.decode(
          (await api.readSource(true, async () => true)).file,
        )
      ).state;
      return [observed, next].map((s) => [
        s.notes.find((n) => n.id === "bb-note").title,
        s.collections.find((c) => c.id === "bb-child").name,
      ]);
    } finally {
      IDBObjectStore.prototype.openCursor = cursor;
      other.close();
    }
  });
  assert.deepEqual(coherent, [
    ["架空", "Child"],
    ["changed together", "changed together"],
  ]);
  run.cases.push(
    "competing transaction changes two stores together after the snapshot",
  );
  await dest.close();
  const reopened = await profile("destination");
  const again = reopened.pages()[0];
  await again.goto(workspace);
  await again.locator("#inspect").click();
  await again.waitForFunction(
    () => document.querySelector("#export").disabled === false,
  );
  assert.ok((await again.locator("#notes option").count()) >= 3);
  assert.deepEqual(await again.evaluate(async () => {
    const { openWorkspace, currentWorkspace } = await import("./storage.js");
    const db = await openWorkspace();
    try {
      const { state } = await currentWorkspace(db);
      return Promise.all(state.attachments.filter((row) => row.id.startsWith("bb-extra-")).map(async (row) =>
        [row.fileName, row.memoId, row.mimeType, row.size, [...new Uint8Array(await row.blob.arrayBuffer())]]));
    } finally {
      db.close();
    }
  }), [
    ["sample.bin", "bb-note", "application/octet-stream", 4, [3, 1, 4, 9]],
    ["Sample.bin", "bb-note", "application/octet-stream", 4, [4, 2, 1, 0]],
    ["資料.bin", "bb-note", "application/octet-stream", 2, [5, 6]],
    ["empty.bin", "bb-note", "application/octet-stream", 0, []],
    ["CON", "bb-note", "application/octet-stream", 1, [1]],
  ]);
  run.cases.push("process restart recovered isolated data");
  run.cases.push("restart preserved duplicate, case-sensitive, Japanese, empty and Windows-reserved attachment metadata and bytes");
  await again.locator("#notes").selectOption({ label: "原稿　raw" });
  if (process.env.MEMO_REPRODUCE_R05) {
    await again.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...args) => {
        crypto.subtle.digest = digest;
        await new Promise((resolve) => { globalThis.resumeRescueDigest = resolve; });
        return digest(...args);
      };
    });
    await again.locator("#rescue").click();
    await again.waitForFunction(() => typeof globalThis.resumeRescueDigest === "function");
    await again.locator("#notes").selectOption({ label: "架空" });
    await again.evaluate(() => globalThis.resumeRescueDigest());
    await again.waitForFunction(() => !document.querySelector("#inspect").disabled);
    if (process.env.MEMO_REPRODUCE_R05 === "baseline") {
      const exportBefore = again.waitForEvent("download");
      await again.locator("#checkpoint").click();
      await exportBefore;
      await again.locator("#confirm").click();
      const download = again.waitForEvent("download");
      await again.locator("#export-rescue").click();
      const codec = await require("./research/memo-ah-complete-recovery/detached-commit.cjs").codecFrom(__dirname);
      const exported = await codec.decode(new Blob([await fs.readFile(await (await download).path())]));
      assert.equal(exported.state.notes.find((note) => note.rescueOrigin)?.title, "raw");
      console.log("R05 BASELINE: switched to 架空, approved and exported raw");
      return;
    }
    assert.equal(await again.locator("#checkpoint").isDisabled(), true);
    assert.equal(await again.locator("#confirm").isDisabled(), true);
    assert.equal(await again.locator("#export-rescue").isDisabled(), true);
    run.cases.push("a delayed result cannot approve or export a formerly selected draft");
    await again.locator("#notes").selectOption({ label: "原稿　raw" });
  }
  await again.locator("#rescue").click();
  await again.waitForFunction(() => !document.querySelector("#checkpoint").disabled);
  assert.match(await again.locator("#preview").innerText(), /部分バックアップ/);
  run.cases.push("an existing draft from a complete generation still produces a partial rescue plan");
  const draftCheckpoint = again.waitForEvent("download");
  await again.locator("#checkpoint").click();
  await draftCheckpoint;
  assert.equal(await again.locator("#confirm").isDisabled(), false);
  await again.locator("#notes").selectOption({ label: "架空" });
  assert.equal(await again.locator("#confirm").isDisabled(), true);
  assert.equal(await again.locator("#export-rescue").isDisabled(), true);
  run.cases.push("changing a saved draft selection invalidates a staged rescue before approval");
  const isolated = await profile("rescue"), rescue = isolated.pages()[0];
  await rescue.goto(workspace);
  await rescue.locator("#rescue-file").setInputFiles(captured.out);
  await rescue.waitForFunction(() => document.querySelector("#rescue-source").options.length >= 2);
  const choices = await rescue.locator("#rescue-source option").allTextContents();
  assert(!choices.includes("ごみ箱の対照"));
  assert(!choices.includes("原稿　架空"));
  await rescue.locator("#rescue-source").selectOption({ label: "架空" });
  assert.match(await rescue.locator("#rescue-text").innerText(), /最終的な削除状態は不明/);
  assert.match(await rescue.locator("#rescue-text").innerText(), /資料\.bin/);
  await rescue.locator("#prepare-rescue").click();
  const rescueCheckpoint = rescue.waitForEvent("download");
  await rescue.locator("#checkpoint").click();
  await rescueCheckpoint;
  assert.equal(await rescue.locator("#export-rescue").isDisabled(), true);
  await rescue.locator("#confirm").click();
  const rescueDownload = rescue.waitForEvent("download");
  await rescue.locator("#export-rescue").click();
  const rescueItem = await rescueDownload;
  const rescueBytes = await fs.readFile(await rescueItem.path());
  const codec = await require("./research/memo-ah-complete-recovery/detached-commit.cjs").codecFrom(__dirname);
  const rescued = await codec.decode(new Blob([rescueBytes]));
  assert.equal(rescued.kind, "partial");
  assert.equal(rescued.state.notes.length, 1);
  assert.notEqual(rescued.state.notes[0].id, "bb-note");
  assert.equal(rescued.state.notes[0].rescueOrigin.noteId, "bb-note");
  assert.equal(rescued.state.attachments.length, 6);
  assert(rescued.state.attachments.every((a) => a.memoId === rescued.state.notes[0].id));
  await rescue.locator("#rescue-source").selectOption({ label: "原稿　raw" });
  assert.equal(await rescue.locator("#export-rescue").isDisabled(), true);
  run.cases.push("selected rescue excluded known deletions, changed IDs, kept provenance and exported one approved note");
  if (engine === "edge" && process.env.MEMO_RECOVERY_OFFLINE) {
    await src.close();
    const cold = await profile("source", { offline: true });
    const coldPage = cold.pages()[0];
    const start = performance.now();
    try {
      await coldPage.goto(origin, { timeout: 5000 });
      await coldPage.locator("#editor").waitFor({ timeout: 5000 });
      run.coldOffline = { appStarts: true, milliseconds: Math.round(performance.now() - start) };
    } catch (error) {
      run.coldOffline = { appStarts: false, failure: error.message.split("\n")[0] };
    }
    await cold.setOffline(false);
    await coldPage.goto(origin);
    await coldPage.locator("#appStartupGuard[aria-busy='false']").waitFor({ state: "attached", timeout: 5000 });
    run.coldOffline.onlineAppStarts = await coldPage.locator("#editor").isVisible();
    if (!run.coldOffline.onlineAppStarts)
      run.coldOffline.onlineGuard = await coldPage.locator("#appStartupGuard").innerText();
    await coldPage.goto(workspace);
    const title = await coldPage.evaluate(async () => {
      const { readSource } = await import("./storage.js");
      const { decode } = await import("./archive.js");
      const snapshot = await readSource(true, async () => true);
      return (await decode(snapshot.file)).state.notes.find(({ id }) => id === "bb-note")?.title;
    });
    assert.equal(title, "changed together");
    run.coldOffline.onlineDatabaseReadback = true;
  }
  run.sourceSha = hash(captured.file);
  run.checkpointSha = hash(await fs.readFile(before));
  run.browser = await again.evaluate(() => navigator.userAgent);
  run.status = "PASS";
  if (process.env.MEMO_BACKUP_EVIDENCE) {
    const output = path.resolve(process.env.MEMO_BACKUP_EVIDENCE, engine);
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(path.join(output, "synthetic-commit.json"), record, { flag: "wx" });
    for (const [name, srcFile] of [
      ["source.mnbackup", captured.out],
      ["partial.mnbackup", partial.out],
      ["checkpoint.mnbackup", before],
    ])
      await fs.copyFile(
        srcFile,
        path.join(output, name),
        require("node:fs").constants.COPYFILE_EXCL,
      );
  }
}
main()
  .catch((e) => {
    run.status = "FAIL";
    run.error = e.stack;
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const ctx of contexts.reverse()) await ctx.close().catch(() => {});
    if (server.listening) await new Promise((ok) => server.close(ok));
    run.ended = new Date().toISOString();
    console.log(JSON.stringify(run));
  });
