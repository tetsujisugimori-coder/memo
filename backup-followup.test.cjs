"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { parseBackup } = require("./emergency-json-restore.js");
const { crc32, parseStoredZipEntries } = require("./markdown-bundle-utils.js");
const { isPortableBackup, parsePortableBackup, buildPortableBackupFiles } = require("./backup-bundle-utils.js");
const { parseLocalNote, serializeLocalNote } = require("./local-markdown.js");
const { buildManifest } = require("./local-sync-utils.js");
const { normalizeTagDefinitions } = require("./tags.js");
const app = fs.readFileSync(require.resolve("./app.js"), "utf8");
const part = (start, end) => app.slice(app.indexOf(start), app.indexOf(end));
const stamp = "2026-01-01T00:00:00.000Z";

test("B1 legacy preview accepts 673 synthetic notes and flags unavailable dependencies", () => {
  const collections = Array.from({ length: 26 }, (_, n) => ({ id: `c${n}`, name: `Collection ${n}` }));
  const notes = Array.from({ length: 673 }, (_, n) => ({ id: `n${n}`, title: `Note ${n}`,
    body: n < 20 ? "![fixture](attachment://missing)" : "fixture", collectionId: `c${n % 26}`,
    deletedAt: n < 80 ? stamp : null, tags: n < 15 ? [`tag${n % 11}`] : [] }));
  const backup = { backupAt: stamp, notes, collections, draftRaw: JSON.stringify({ id: "n0", body: "synthetic draft" }) };
  const plan = parseBackup(backup);
  assert.equal(plan.total, 699);
  assert.equal(plan.groups.notes.filter(note => note.deletedAt).length, 80);
  assert.equal(plan.hasDraft, true);
  assert.equal(plan.sourceCompleteness, "SOURCE_REPORTS_PARTIAL");
  assert.equal(plan.referenceWarnings.length, 20);
  assert.throws(() => parseBackup({ ...backup, unrecognized: true }));
  assert.throws(() => parseBackup({ ...backup, notes: notes.concat(notes[0]) }));
});

test("B2 folder restore visits the same snapshot despite removing processed candidates", async () => {
  for (const count of [0, 1, 2, 3, 10, 100, 631]) {
    const pending = Array.from({ length: count }, (_, n) => ({ classification: { type: "restore" }, parsed: { metadata: { memoNexusId: `n${n}` } }, path: `notes/${n}.md` }));
    const applied = [];
    const sandbox = {
      localDirectoryHandle: {}, localScanCandidates: pending,
      createLocalSaveRequest: () => ({ directoryHandle: {} }), localSaveRequestIsCurrent: () => true,
      localFs: { queryPermission: async () => "granted" },
      startupResilience: { withDeadline: fn => fn(), LIMITS: {} },
      readLocalRestoreMetadata: async () => ({ incomingCollections: [], incomingTags: [] }),
      restoreLocalMetadata: async () => ({ tags: 0, collections: 0 }),
      scanExternalLocalMarkdown: async () => ({ candidates: pending }),
      applyLocalCandidate: async index => { const [row] = pending.splice(index, 1); applied.push(row.parsed.metadata.memoNexusId); return true; },
      getAllNotes: async () => [], synchronizeRegisteredTagsForNotes: async () => [], renderAll() {}, localFolderStatus: {}
    };
    await vm.runInNewContext(`${part("async function restoreFromLocalFolder()", "function renderLocalScanResults()")}; restoreFromLocalFolder()`, sandbox);
    assert.equal(applied.length, count, `input ${count}: processed ${applied.length}`);
    assert.equal(new Set(applied).size, count);
  }
});

test("B2 rejects corrupt folder metadata before applying notes or management data", async () => {
  const source = part("async function readLocalRestoreMetadata(", "function renderLocalScanResults()");
  for (const [collections, tags] of [["{}", null], [null, "{"], [
    '[{"id":"a","name":"A"},{"id":"a","name":"duplicate"}]', "[]"
  ]]) {
    const sandbox = {
      localDirectoryHandle: {},
      createLocalSaveRequest: () => ({ directoryHandle: {} }), localSaveRequestIsCurrent: () => true,
      startupResilience: { withDeadline: fn => fn(), LIMITS: {} },
      localFs: { queryPermission: async () => "granted", resolveWorkspaceRoot: async () => ({}) },
      optionalLocalText: (_root, name) => name === "collections.json" ? collections : tags,
      window: { MemoNexusBackupBundleUtils: require("./backup-bundle-utils.js") },
      parseCollections: require("./local-sync-utils.js").parseCollections, normalizeTagDefinitions,
      scanExternalLocalMarkdown: async () => ({ candidates: [{ classification: { type: "restore" } }] }),
      withLocalRestoreTransaction: () => assert.fail("Unexpected metadata write"),
      applyLocalCandidate: () => assert.fail("Unexpected note write")
    };
    await assert.rejects(vm.runInNewContext(source + "; restoreFromLocalFolder()", sandbox),
      /不正|JSON|Unexpected (?:token|end)|Expected property name/);
  }
});

test("B2 restores a managed PDF without a body reference", async () => {
  const pdf = new File(["%PDF-fixture"], "one.pdf", { type: "application/pdf" });
  const candidate = { parsed: { assetPaths: [], metadata: { memoNexusId: "n1", attachments: [{ id: "a1", fileName: "one.pdf", mimeType: "application/pdf", kind: "pdf" }] } } };
  const sandbox = { candidate, localDirectoryHandle: {}, localSyncState: { assets: { a1: { memoId: "n1", fileName: "one.pdf", mimeType: "application/pdf" } } },
    localFs: { resolveWorkspaceRoot: async () => ({}), readFile: async () => pdf },
    getAttachmentRecord: async () => null, resolveImportedAttachmentId: () => "generated", crypto,
    localMimeType: (_name, type) => type, Blob, TextDecoder };
  const result = await vm.runInNewContext(`${part("async function candidateAttachments(", "function noteFromLocalCandidate(")}; candidateAttachments(candidate, 'n1')`, sandbox);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].memoId, "n1");
  assert.equal(result.records[0].mimeType, "application/pdf");
  sandbox.localSyncState = { assets: {} };
  candidate.parsed.assetPaths = ["../assets/one.pdf"];
  const copied = await vm.runInNewContext(`${part("async function candidateAttachments(", "function noteFromLocalCandidate(")}; candidateAttachments(candidate, 'n1')`, sandbox);
  assert.equal(copied.records.length, 1);
  assert.equal(copied.records[0].id, "generated");
  assert.equal(copied.held.length, 0);
});

const makeZip = vm.runInNewContext(`${part("async function makeZip(files)", "function uniqueZipFileNames(")}; makeZip`, {
  TextEncoder, Uint8Array, ArrayBuffer, Blob, crc32, zipDosDateTime: () => ({ dosTime: 0, dosDate: 0 })
});
const zipBytes = async files => new Uint8Array(await (await makeZip(files)).arrayBuffer());

test("B3 refuses altered CRC, directory and path entries", async () => {
  const sample = await zipBytes([{ name: "synthetic.md", content: "sample" }]);
  assert.equal(parseStoredZipEntries(sample).length, 1);
  const directory = new DataView(sample.buffer).getUint32(sample.length - 6, true);
  for (const [name, mutate] of [
    ["CRC", bad => { bad[42] ^= 1; }],
    ["central directory", bad => { bad[directory] = 0; }],
    ["local mismatch", bad => { bad[30] ^= 1; }],
    ["truncated", bad => bad.subarray(0, bad.length - 1)],
    ["size", bad => { bad[directory + 23] = 0xff; }],
    ["inflated size", bad => { const view = new DataView(bad.buffer); view.setUint32(directory + 20, 105 * 1024 * 1024, true); view.setUint32(directory + 24, 105 * 1024 * 1024, true); }],
    ["unknown method", bad => { bad[directory + 10] = 8; }]
  ]) {
    const copy = sample.slice();
    assert.throws(() => parseStoredZipEntries(mutate(copy) ?? copy), { name: "Error" }, name);
  }
  for (const names of [["X.md", "x.md"], ["x.md", "x.md"], ["../x.md"], ["x:ads.md"]]) {
    const bad = await zipBytes(names.map(name => ({ name, content: "sample" })));
    assert.throws(() => parseStoredZipEntries(bad));
  }
});

test("B3 validates manifest counts and distinguishes a missing manifest from Markdown ZIP", async () => {
  const manifest = { format: "memo-nexus-backup", version: 6, exportedAt: stamp, notesCount: 2 };
  const files = [{ name: "collections.json", content: "[]" },
    { name: "notes/n.md", content: serializeLocalNote({ id: "n", title: "Fixture" }, "note") }];
  const withoutManifest = parseStoredZipEntries(await zipBytes(files));
  assert.equal(isPortableBackup(withoutManifest), true);
  assert.equal(parsePortableBackup(withoutManifest, { parseNote: parseLocalNote, verifyInventory: true }), null);
  const options = { parseNote: parseLocalNote, verifyInventory: true };
  for (const [content, error] of [[JSON.stringify(manifest), /収録件数/], ["{", /壊れています/]]) {
    const entries = parseStoredZipEntries(await zipBytes([...files, { name: "manifest.json", content }]));
    assert.throws(() => parsePortableBackup(entries, options), error);
  }
});

test("B3 formal export keeps attachment MIME before restoring", async () => {
  const contents = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "application/pdf", "text/plain;charset=utf-8", "application/octet-stream"];
  const note = { id: "n", title: "Fixture", body: contents.map((_, n) => `![test](attachment://a${n})`).join("\n") };
  const fixtures = contents.map((type, n) => ({ id: `a${n}`, memoId: note.id, fileName: n === 6 ? "readme" : `attachment-${n}`, mimeType: type,
    blob: new Blob([`bytes-${n}`], { type }) }));
  const sandbox = { APP_VERSION: "0.5.0", STORE_NAME: "notes", COLLECTION_STORE_NAME: "collections", TAG_STORE_NAME: "tags",
    ATTACHMENT_STORE_NAME: "attachments", readPortableBackupState: async () => ({ notes: [note], collections: [], tags: [], attachments: fixtures }),
    Blob, withNormalizedFlag: value => value, withNormalizedMemoTags: value => value, compareDateTimes: () => 0, attachmentExtension: () => "bin",
    safeStableNoteFileName: () => "n.md", sanitizeWindowsName: () => "n", serializeLocalNote, buildManifest, serializeCollections: () => "[]",
    window: { MemoNexusBackupBundleUtils: require("./backup-bundle-utils.js") },
    buildPortableBackupFiles, normalizeTagDefinitions, currentTheme: () => "dark",
    extractAttachmentReferenceIds: require("./attachment-utils.js").extractAttachmentReferenceIds };
  const files = await vm.runInNewContext(`${part("async function buildPortableBackupZipFiles(state)", "async function makeZip(files)")}; buildPortableBackupZipFiles()`, sandbox);
  const entries = parseStoredZipEntries(await zipBytes(files));
  const imported = parsePortableBackup(entries, { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.deepEqual(imported.settings, { version: 1, theme: "dark" });
  assert.deepEqual(imported.notes[0].attachments.map(item => item.mimeType), contents);
  assert.deepEqual(imported.notes[0].attachments.map(item => item.fileName), fixtures.map(item => item.fileName));
  assert.deepEqual(imported.notes[0].attachments.map(item => item.id), fixtures.map(item => item.id));
  assert.equal(imported.notes[0].note.body, note.body);
  const markdown = files.find(entry => entry.name === "notes/n.md");
  const original = markdown.content;
  markdown.content += "\n![broken](attachment://missing)";
  const brokenEntries = await zipBytes(files);
  assert.throws(() => parsePortableBackup(parseStoredZipEntries(brokenEntries), { parseNote: parseLocalNote, normalizeTagDefinitions }), /対応する本体/);
  markdown.content = original;
  markdown.content = markdown.content.replace(/^attachments: (\[.*\])$/m, (_full, encoded) => {
    const declarations = JSON.parse(encoded);
    declarations.unshift({ ...declarations[0], id: "duplicate-declaration" });
    return `attachments: ${JSON.stringify(declarations)}`;
  });
  assert.throws(() => parsePortableBackup(files.map(file => ({ name: file.name, data: typeof file.content === "string"
    ? new TextEncoder().encode(file.content) : new Uint8Array() })), { parseNote: parseLocalNote, normalizeTagDefinitions }), /重複/);
});
