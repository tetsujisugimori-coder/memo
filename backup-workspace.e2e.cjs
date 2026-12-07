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
async function main() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "MNBB-"));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  const workspace = origin + "/backup-workspace/index.html";
  async function profile(name) {
    const ctx = await (
      engine === "edge" ? pw.chromium : pw[engine]
    ).launchPersistentContext(path.join(tmp, name), {
      headless: true,
      ...(engine === "edge"
        ? { channel: "msedge", chromiumSandbox: true }
        : {}),
      acceptDownloads: true,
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
  await view.locator("#file").setInputFiles(captured.out);
  await view.waitForFunction(
    () => !document.querySelector("#checkpoint").disabled,
  );
  assert.equal(await view.locator("#confirm").isDisabled(), true);
  assert.match(await view.locator("#preview").innerText(), /完全バックアップ/);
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
  const adverse = await view.evaluate(async () => {
    const api = await import("./storage.js"),
      archive = await import("./archive.js"),
      db = await api.openWorkspace(),
      out = [];
    try {
      const initial = await api.currentWorkspace(db),
        file = await api.exportActive(db);
      const a = await api.preview(db, file),
        b = await api.preview(db, file);
      await api.checkpoint(db, a);
      await api.checkpoint(db, b);
      await api.commit(db, a, true);
      try {
        await api.commit(db, b, true);
      } catch {
        out.push("stale target rejected");
      }
      const p = await api.preview(db, file);
      await api.checkpoint(db, p);
      const tx = db.transaction("checkpoints", "readwrite");
      tx.objectStore("checkpoints").put(new Uint8Array([0]), p.checkpoint);
      await new Promise((ok) => (tx.oncomplete = ok));
      try {
        await api.commit(db, p, true);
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
      const plan = await api.preview(
        db,
        await archive.encode(old, initial.coverage, "older-source"),
      );
      if (
        !plan.state.notes.some((n) => n.id === "bb-deleted") &&
        plan.state.drafts.some((d) => d.body === "old body")
      )
        out.push("old note held as a draft behind destination tombstone");
      const corrupt = new Uint8Array(await file.arrayBuffer());
      corrupt[corrupt.length - 1] ^= 1;
      try {
        await api.preview(db, new Blob([corrupt]));
      } catch {
        out.push("corrupt input rejected");
      }
      const interrupted = await api.preview(db, file);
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
        await api.commit(db, interrupted, true);
      } catch (err) {
        if (injected && err.message.includes("SAVE_UNKNOWN"))
          out.push("failed final readback remains unknown");
      } finally {
        IDBObjectStore.prototype.get = originalGet;
      }
      try {
        await api.preview(db, file);
      } catch (err) {
        if (err.message.includes("SAVE_UNKNOWN"))
          out.push("restart cannot clear missing readback");
      }
      await api.inspectAndConfirm(db);
      if ((await api.preview(db, file)).incoming.kind === "complete")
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
  });
  assert.equal(adverse.out.length, 9);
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
  run.cases.push("process restart recovered isolated data");
  run.sourceSha = hash(captured.file);
  run.checkpointSha = hash(await fs.readFile(before));
  run.browser = await page.evaluate(() => navigator.userAgent);
  run.status = "PASS";
  if (process.env.MEMO_BACKUP_EVIDENCE) {
    const output = path.resolve(process.env.MEMO_BACKUP_EVIDENCE, engine);
    await fs.mkdir(output, { recursive: true });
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
