"use strict";
// Synthetic fixtures on a fresh loopback origin. Never opens an owner profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");
const { chromium, webkit } = require("playwright");

const baselinePath = process.argv[2];
const baseline = Boolean(baselinePath);
const root = path.resolve(baselinePath || __dirname);
const browserName = process.env.MEMO_PR461_BROWSER || "chromium";
const browserType = browserName === "webkit" ? webkit : chromium;
const mode = baseline ? "baseline defect control" : "revised behavior";
const watchdog = setTimeout(() => {
  console.error("Synthetic browser suite exceeded 180 seconds:", browserName, mode);
  process.exit(1);
}, 180000);
watchdog.unref();
const note = (id, fields = {}) => ({ id, title: id, body: "synthetic", tags: [], ...fields });
const backup = stores => ({
  format: "memo-nexus-emergency-readonly", version: 1,
  statuses: Object.fromEntries(Object.keys(stores).map(key => [key, "collected"])), stores
});
const file = (name, stores) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup(stores))) });
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const full = path.resolve(root, "." + url.pathname);
  if (!full.startsWith(root + path.sep)) return response.writeHead(403).end();
  const type = { ".html": "text/html;charset=UTF-8", ".js": "text/javascript", ".css": "text/css" }[path.extname(full)]
    || "application/octet-stream";
  fs.readFile(full, (error, bytes) => error ? response.writeHead(404).end()
    : response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(bytes));
});

let browser, origin;
test.before(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  const executablePath = process.env.MEMO_PR461_BROWSER_EXECUTABLE;
  browser = await browserType.launch({
    ...(browserName === "msedge" ? { channel: "msedge" } : {}),
    ...(executablePath ? { executablePath } : {})
  });
  console.log("browser", browserName, browser.version(), mode);
});
test.after(async () => {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
});

async function appPage(context) {
  const page = await context.newPage();
  const startupErrors = [];
  const recordResourceError = (request, reason) => {
    if (["document", "script", "stylesheet"].includes(request.resourceType())) {
      startupErrors.push(`${new URL(request.url()).pathname} ${reason}`);
    }
  };
  const onPageError = error => startupErrors.push(`${error.name}: ${error.message}`);
  const onRequestFailed = request => recordResourceError(request, request.failure()?.errorText);
  const onResponse = response => {
    if (response.status() >= 400) recordResourceError(response.request(), `HTTP ${response.status()}`);
  };
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);
  try {
    const response = await page.goto(origin + "/index.html", { waitUntil: "domcontentloaded" });
    assert.ok(response?.ok(), `App document returned ${response?.status() ?? "no response"}`);
    await page.waitForFunction(() => {
      try {
        return Boolean(db) && localSaveConfigVerified;
      } catch (error) {
        if (!(error instanceof ReferenceError)) throw error;
        return false;
      }
    });
  } catch (error) {
    const details = startupErrors.length ? ` (${startupErrors.join(", ")})` : "";
    const reason = String(error).split("\n", 1)[0];
    throw new Error(`Memo Nexus did not become ready at ${page.url()}: ${reason}${details}`, { cause: error });
  } finally {
    page.off("response", onResponse);
    page.off("requestfailed", onRequestFailed);
    page.off("pageerror", onPageError);
  }
  return page;
}

async function fixture(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const app = await appPage(context);
  const restore = await context.newPage();
  await restore.goto(origin + "/emergency-restore.html");
  return { app, restore, context };
}

async function upload(restore, stores, name = "synthetic.json", mark = () => {}) {
  mark("setting synthetic file");
  await restore.locator("#emergencyFile").setInputFiles(file(name, stores));
  mark("awaiting format validation");
  await restore.getByText("形式検証OK").waitFor();
  mark("checking consent");
  await restore.locator("#restoreConfirm").check();
  mark("clicking restore");
  await restore.locator("#restoreRun").click();
  mark("restore click complete");
}

async function exists(app, id) {
  return app.evaluate(async key => {
    const records = await getStoredNotes();
    return records.some(record => record.id === key);
  }, id);
}

test("P2-01 destination and source tombstones prevent resurrection", async t => {
  const { app, restore } = await fixture(t);
  const peer = await appPage(restore.context());
  // A second connection acquires the write scope before the restoration.
  await peer.evaluate(async () => {
    const tx = db.transaction(["notes", "note-tombstones"], "readwrite");
    tx.objectStore("note-tombstones").put({ noteId: "deleted", deletionId: "old", deletedAt: new Date().toISOString() });
    tx.objectStore("notes").delete("deleted");
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  });
  await upload(restore, { notes: [note("deleted"), note("deleted-in-source"), note("healthy")],
    "note-tombstones": [{ noteId: "deleted-in-source", deletionId: "source" }] });
  await restore.getByText(/復元完了/).waitFor();
  assert.equal(await exists(app, "deleted"), baseline);
  assert.equal(await exists(app, "deleted-in-source"), baseline);
  assert.equal(await exists(app, "healthy"), true);
});

test("P2-02 decoded invalid keys never leave partial writes", async t => {
  const { app, restore } = await fixture(t);
  await upload(restore, {
    notes: [note("before-invalid")],
    collections: [{ id: "invalid", __memoNexusBinary: "base64", data: "YWJj", size: 3 }]
  });
  await restore.getByText(/復元失敗/).waitFor();
  assert.equal(await exists(app, "before-invalid"), baseline);
});

test("write exceptions and failed requests abort the whole IndexedDB transaction", async t => {
  const { app, restore } = await fixture(t);
  await restore.evaluate(() => {
    const actualAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (record, ...args) {
      if (record.id === "throw-sync") throw new Error("synthetic synchronous failure");
      if (record.id === "fail-request") actualAdd.call(this, record, ...args);
      return actualAdd.call(this, record, ...args);
    };
  });
  for (const failing of ["throw-sync", "fail-request"]) {
    const early = "before-" + failing;
    await upload(restore, { notes: [note(early), note(failing)] }, failing + ".json");
    await restore.getByText(/復元失敗/).waitFor();
    assert.equal(await exists(app, early), false);
    assert.equal(await exists(app, failing), false);
  }
});

test("P2-03 consent stays linked to the chosen file", async t => {
  const { app, restore } = await fixture(t);
  await restore.evaluate(() => {
    const nativeText = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== "old.json") return nativeText.call(this);
      return new Promise(resolve => { window.releaseOldFile = () => resolve(nativeText.call(this)); });
    };
  });
  const input = restore.locator("#emergencyFile");
  await input.setInputFiles(file("old.json", { notes: [note("old-selection")] }));
  await restore.waitForFunction(() => typeof window.releaseOldFile === "function");
  await input.setInputFiles(file("new.json", { notes: [note("new-selection"), note("new-other")] }));
  await restore.getByText(/候補合計 2 件/).waitFor();
  await restore.locator("#restoreConfirm").check();
  await restore.evaluate(async () => { await window.releaseOldFile(); });
  // A subsequent task runs after the old file's text promise has settled.
  await restore.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  await restore.locator("#restoreRun").click();
  await restore.getByText(/復元完了/).waitFor();
  assert.equal(await exists(app, "old-selection"), baseline);
  assert.equal(await exists(app, "new-selection"), !baseline);
});

async function attachmentExists(app, id) {
  return app.evaluate(async key => Boolean(await getAttachmentRecord(key)), id);
}

test("P3-01 missing parent, tag, attachment, or owner rolls back", async t => {
  const badReferences = [
    { collections: [{ id: "orphan-folder", parentId: "missing" }] },
    { notes: [note("bad-tag", { tags: ["missing"] })] },
    { notes: [note("bad-attachment", { body: "![synthetic](attachment://missing)" })] },
    { attachments: [{ id: "orphan", memoId: "missing", size: 1,
      blob: { __memoNexusBinary: "base64", data: "YQ==", mimeType: "image/png", size: 1 } }] }
  ];
  for (const [index, bad] of badReferences.entries()) {
    await t.test("reference control " + index, async subtest => {
      const mark = phase => console.log(`reference control ${index}: ${phase}`);
      mark("fixture start");
      const { app, restore } = await fixture(subtest);
      mark("fixture ready");
      const id = "control-" + index;
      const verifyWebKitRollback = index === 3 && browserName === "webkit" && baseline;
      const existingNote = verifyWebKitRollback ? note("existing-before-rollback") : null;
      async function withinRollbackDeadline(phase, check) {
        let timer;
        try {
          return await Promise.race([
            check(),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error(`WebKit baseline: ${phase} exceeded 12 seconds`)), 12000);
            })
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (verifyWebKitRollback) {
        await withinRollbackDeadline("seed existing note", () => app.evaluate(record => new Promise((resolve, reject) => {
          const transaction = db.transaction("notes", "readwrite");
          transaction.oncomplete = resolve;
          transaction.onabort = () => reject(transaction.error || new Error("Existing note seed aborted"));
          transaction.objectStore("notes").add(record);
        }), existingNote));
        await withinRollbackDeadline("arm restore transaction observation", () => restore.evaluate(() => {
          const prototype = IDBDatabase.prototype;
          const openTransaction = prototype.transaction;
          window.rollbackTransactionEvents = [];
          prototype.transaction = function (stores, mode) {
            const transaction = Reflect.apply(openTransaction, this, arguments);
            if (this.name === "memo-nexus" && mode === "readwrite" && Array.isArray(stores) &&
                stores.includes("notes") && stores.includes("attachments")) {
              prototype.transaction = openTransaction;
              for (const type of ["error", "abort", "complete"]) {
                transaction.addEventListener(type, event => {
                  window.rollbackTransactionEvents.push({ type, error: event.target.error?.name ?? null });
                });
              }
            }
            return transaction;
          };
        }));
      }
      const observeOrphanWrite = index === 3 && browserName !== "webkit";
      if (observeOrphanWrite) {
        await restore.evaluate(() => {
          const add = IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add = function (record, ...args) {
            if (record.id === "orphan") window.orphanWriteAttempted = true;
            return add.call(this, record, ...args);
          };
        });
      }
      mark("upload start");
      await upload(restore, { ...bad, notes: [note(id), ...(bad.notes ?? [])] }, id + ".json", mark);
      mark("upload complete; awaiting terminal status");
      const status = restore.locator("#restoreStatus");
      await restore.waitForFunction(() => /復元(?:完了|失敗)/.test(document.getElementById("restoreStatus").textContent));
      const message = await status.textContent();
      mark("terminal status observed");
      if (observeOrphanWrite) assert.equal(await restore.evaluate(() => Boolean(window.orphanWriteAttempted)), baseline);
      if (verifyWebKitRollback) {
        assert.match(message, /復元失敗/);
        mark("waiting for restore transaction to settle");
        const terminal = await restore.waitForFunction(() => window.rollbackTransactionEvents
          .find(event => event.type === "abort" || event.type === "complete")?.type, null, { timeout: 12000 });
        const outcome = await terminal.jsonValue();
        assert.equal(outcome, "abort", "The attempted restore must abort before peer readback");
        mark("restore transaction aborted");

        mark("reading note, attachment, and existing note from peer tab");
        const result = await withinRollbackDeadline("peer IndexedDB readback", () => app.evaluate(
          ({ noteId, existingId }) => new Promise((resolve, reject) => {
            const transaction = db.transaction(["notes", "attachments"], "readonly");
            const notes = transaction.objectStore("notes");
            const restoredNote = notes.get(noteId);
            const restoredAttachment = transaction.objectStore("attachments").get("orphan");
            const preservedNote = notes.get(existingId);
            transaction.onabort = () => reject(transaction.error || new Error("Peer readback aborted"));
            transaction.oncomplete = () => resolve({
              notePresent: restoredNote.result !== undefined,
              attachmentPresent: restoredAttachment.result !== undefined,
              existingNote: preservedNote.result
            });
          }), { noteId: id, existingId: existingNote.id }));
        assert.equal(result.notePresent, false, "The restored note must be absent after abort");
        assert.equal(result.attachmentPresent, false, "The orphan attachment must be absent after abort");
        assert.deepEqual(result.existingNote, existingNote, "The existing note must retain its original values");
        mark("rolled-back keys absent and existing note preserved");
        return;
      }
      assert.match(message, baseline ? /復元完了/ : /復元失敗/);
      mark("checking note");
      assert.equal(await exists(app, id), baseline);
      if (index === 3) {
        mark("checking attachment");
        if (!baseline) assert.match(message, /添付の所有メモが見つかりません/);
        assert.equal(await attachmentExists(app, "orphan"), baseline);
      }
      mark("checks complete");
    });
  }
});

test("normal restore preserves the existing ID from another tab", async t => {
  const { app, restore, context } = await fixture(t);
  const peer = await appPage(context);
  await peer.evaluate(async () => {
    const tx = db.transaction(["notes", "note-tombstones"], "readwrite");
    tx.objectStore("notes").add({ id: "peer-saved", title: "peer", body: "peer committed", revision: 9 });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  });
  await upload(restore, { notes: [note("peer-saved"), note("added-only")] });
  await restore.getByText(/復元完了：追加 1 件/).waitFor();
  assert.equal(await app.evaluate(async () => (await getStoredNotes()).find(note => note.id === "peer-saved").body), "peer committed");
});

async function configureFolder(page, useCurrent = false) {
  await page.evaluate(async join => {
    localFs.supportStatus = () => ({ supported: true });
    localFs.queryPermission = async () => "granted";
    localFs.selectDirectory = async () => ({ kind: "directory", name: window.fixtureFolder || "A" });
    localFs.resolveWorkspaceRoot = async handle => handle;
    localFs.readJson = async (_root, _name, fallback) => fallback;
    localFs.readText = async () => { throw new DOMException("synthetic no metadata", "NotFoundError"); };
    localFs.scanMarkdownFiles = async () => ["first.md", "second.md"].map(name => ({
      name, path: name, file: { text: async () => "Synthetic " + name, lastModified: 1 }
    }));
    // The handles are serializable test doubles. File equality is represented by their fixture name.
    localSaveTargetsMatch = async (left, right) => Boolean(left && right && left.name === right.name);
    if (join) {
      if (localFs.initializeLocalTarget) {
        const current = await localFs.initializeLocalTarget(db, LOCAL_CONFIG_STORE_NAME);
        await setLocalSaveTarget(current.handle);
        localSaveTargetBinding = current.binding;
      } else {
        await setLocalSaveTarget(await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "directoryHandle"));
      }
      localSaveSettings = { enabled: true };
    } else {
      if (!await selectLocalSaveFolder()) throw Error("synthetic directory selection failed");
    }
  }, useCurrent);
}

async function folderFixture(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const first = await appPage(context);
  const second = await appPage(context);
  await configureFolder(first);
  await configureFolder(second, true);
  return { first, second };
}

async function scanned(page) {
  return page.evaluate(async () => {
    const analysis = await scanExternalLocalMarkdown({ automatic: true, throwOnError: true });
    return analysis.candidates.map(candidate => candidate.path);
  });
}

async function restoredPath(page, pathName) {
  return page.evaluate(async name => (await getStoredNotes()).some(note => note.body === "Synthetic " + name), pathName);
}

async function watchBaselineImport(page) {
  if (!baseline) return;
  await page.evaluate(() => {
    window.fixtureWrites = [];
    const actual = persistIncomingNote;
    persistIncomingNote = async incoming => {
      window.fixtureWrites.push(incoming.body);
      return actual(incoming);
    };
  });
}

async function assertFolderRestore(page, error) {
  if (baseline) {
    // The old path reaches the write boundary, then an unrelated missing-revision
    // exception can stop it. Keep that exception visible in the red control.
    if (error) assert.match(error, /reading 'body'|previous\.body/);
    assert.ok((await page.evaluate(() => window.fixtureWrites)).includes("Synthetic first.md"));
  } else {
    assert.equal(error, null);
    assert.equal(await restoredPath(page, "first.md"), false);
    assert.equal(await restoredPath(page, "second.md"), true);
  }
}

test("P2-04 another tab sees an exclusion already committed to the shared store", async t => {
  const { first, second } = await folderFixture(t);
  assert.deepEqual(await scanned(first), ["first.md", "second.md"]);
  await first.evaluate(() => applyLocalCandidate(0, "exclude"));
  await watchBaselineImport(second);
  const error = await second.evaluate(() => restoreFromLocalFolder().then(() => null, error => String(error)));
  await assertFolderRestore(second, error);
});

test("P2-04 exclusion after scan also fences the restore transaction", async t => {
  const { first, second } = await folderFixture(t);
  await scanned(first);
  await watchBaselineImport(second);
  await second.evaluate(() => {
    const actual = candidateAttachments;
    candidateAttachments = async (candidate, ...args) => {
      if (candidate.path === "first.md") await new Promise(resolve => { window.resumeImport = resolve; });
      return actual(candidate, ...args);
    };
    window.restoreInFlight = restoreFromLocalFolder().then(() => null, error => String(error));
  });
  await second.waitForFunction(() => typeof window.resumeImport === "function");
  await first.evaluate(async () => {
    await applyLocalCandidate(0, "exclude");
    // Revised acknowledgement retains a committed record even for a stale scan.
    if (localFs.getTargetExclusions) {
      await localFs.removePendingExclusions(db, LOCAL_CONFIG_STORE_NAME, ["first.md"], localSaveTargetBinding);
    }
  });
  const error = await second.evaluate(() => { window.resumeImport(); return window.restoreInFlight; });
  await assertFolderRestore(second, error);
});

test("P2-05 old folder cannot pollute new target and retained exclusions remain scoped", async t => {
  const { first, second } = await folderFixture(t);
  await scanned(first);
  await first.evaluate(() => applyLocalCandidate(1, "exclude"));
  await second.evaluate(async () => {
    window.fixtureFolder = "B";
    if (!await selectLocalSaveFolder()) throw Error("synthetic switch failed");
  });
  const stale = await first.evaluate(async () => {
    try { await applyLocalCandidate(0, "exclude"); return null; } catch (error) { return error.code; }
  });
  assert.equal(stale, baseline ? null : "local-target-changed");
  if (baseline) {
    assert.deepEqual(await second.evaluate(() => localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "pendingExclusions")), ["first.md"]);
  } else {
    assert.deepEqual(await scanned(second), ["first.md", "second.md"]);
    await second.evaluate(async () => {
      window.fixtureFolder = "A";
      if (!await selectLocalSaveFolder()) throw Error("synthetic revisit failed");
    });
    assert.deepEqual(await scanned(second), ["first.md"]);
  }
});

test("a folder switch while attachment preparation is pending fences the commit", { skip: baseline }, async t => {
  const { first, second } = await folderFixture(t);
  await first.evaluate(() => {
    const actual = candidateAttachments;
    candidateAttachments = async (...args) => {
      await new Promise(resolve => { window.resumeOldFolder = resolve; });
      return actual(...args);
    };
    window.staleImport = restoreFromLocalFolder().then(() => null, error => error.code);
  });
  await first.waitForFunction(() => typeof window.resumeOldFolder === "function");
  await second.evaluate(async () => {
    window.fixtureFolder = "B";
    if (!await selectLocalSaveFolder()) throw Error("synthetic switch failed");
  });
  const outcome = await first.evaluate(() => { window.resumeOldFolder(); return window.staleImport; });
  assert.equal(outcome, "local-target-changed");
  assert.equal(await restoredPath(second, "first.md"), false);
});

test("P3-02 duplicate exclusion does not consume the next candidate", async t => {
  const { first } = await folderFixture(t);
  await scanned(first);
  const remaining = await first.evaluate(async () => {
    await Promise.all([applyLocalCandidate(0, "exclude"), applyLocalCandidate(0, "exclude")]);
    return localScanCandidates.map(candidate => candidate.path);
  });
  assert.deepEqual(remaining, baseline ? [] : ["second.md"]);
});

async function selectFolderB(page) {
  await page.evaluate(async () => {
    window.fixtureFolder = "B";
    if (!await selectLocalSaveFolder()) throw new Error("synthetic switch failed");
  });
}

async function storedNote(page, id) {
  return page.evaluate(async noteId => (await getStoredNotes()).find(item => item.id === noteId), id);
}

test("an old folder save cannot commit note metadata after another tab switches", { skip: baseline }, async t => {
  const { first, second } = await folderFixture(t);
  const id = await first.evaluate(async () => {
    const saved = await createNote("Synthetic save", "Old folder body");
    localFs.ensureWorkspaceLayout = async handle => ({ root: handle });
    localFs.readFile = async () => { throw new DOMException("synthetic empty workspace", "NotFoundError"); };
    localFs.writeFile = async () => {};
    localFs.writeJson = async () => {};
    performLocalWorkspaceSave.beforeMetadataTransaction = () => new Promise(resolve => { window.resumeOldWrite = resolve; });
    window.oldSave = performLocalWorkspaceSave("synthetic old folder");
    return saved.id;
  });
  await first.waitForFunction(() => typeof window.resumeOldWrite === "function");
  const before = await storedNote(second, id);
  const blocked = await second.evaluate(async () => {
    window.fixtureFolder = "B";
    return { ok: await selectLocalSaveFolder(), status: localSaveState.errorCode };
  });
  assert.deepEqual(blocked, { ok: false, status: "write-intent-pending" });
  assert.deepEqual(await storedNote(second, id), before);
  // Simulate a stale client that does not honor the current write-intent guard.
  // The metadata transaction must still reject the obsolete target epoch.
  await second.evaluate(async () => {
    const binding = await localFs.getConfig(db, LOCAL_CONFIG_STORE_NAME, "directoryTargets");
    await localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "directoryTargets", { ...binding, epoch: crypto.randomUUID() });
  });
  assert.equal(await first.evaluate(() => { window.resumeOldWrite(); return window.oldSave; }), false);
  const after = await storedNote(second, id);
  assert.equal(after.localSavedAt, before.localSavedAt);
  assert.equal(after.revision, before.revision);
});

async function prepareLocalChoice(page, pause) {
  return page.evaluate(async paused => {
    const note = await createNote("Synthetic conflict", "original");
    const name = "synthetic.md";
    localSyncState.notes[note.id] = { fileName: name };
    localScanCandidates = [{
      name, path: "notes/" + name, parsed: { metadata: {}, body: "folder replacement", assetPaths: [] },
      file: { lastModified: 1 }, classification: { type: "conflict", existing: note, currentLocalHash: "synthetic" }
    }];
    if (paused) {
      const actual = candidateAttachments;
      candidateAttachments = async (...args) => {
        await new Promise(resolve => { window.resumeChoice = resolve; });
        return actual(...args);
      };
    }
    window.localChoice = applyLocalCandidate(0, "local").then(ok => ({ ok }), error => ({ code: error.code, message: error.message }));
    return note.id;
  }, pause);
}

test("manual local choice commits while current and rejects a switched old folder", { skip: baseline }, async t => {
  const { first, second } = await folderFixture(t);
  const normal = await prepareLocalChoice(first, false);
  assert.deepEqual(await first.evaluate(() => window.localChoice), { ok: true });
  assert.equal((await storedNote(second, normal)).body, "folder replacement");

  const id = await prepareLocalChoice(first, true);
  await first.waitForFunction(() => typeof window.resumeChoice === "function");
  await selectFolderB(second);
  const result = await first.evaluate(() => { window.resumeChoice(); return window.localChoice; });
  assert.equal(result.code, "local-target-changed");
  assert.equal((await storedNote(second, id)).body, "original");
});

test("manual local choice preserves an edit committed during attachment preparation", { skip: baseline }, async t => {
  const { first, second } = await folderFixture(t);
  const id = await prepareLocalChoice(first, true);
  await first.waitForFunction(() => typeof window.resumeChoice === "function");
  await first.evaluate(async noteId => {
    openNote(noteId);
    editor.value = "fresh user typing";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "fresh user typing" }));
    await flushSave();
  }, id);
  assert.equal((await storedNote(second, id)).body, "fresh user typing");
  const result = await first.evaluate(() => { window.resumeChoice(); return window.localChoice; });
  assert.equal(result.code, "local-choice-base-changed");
  assert.equal((await storedNote(second, id)).body, "fresh user typing");
});
