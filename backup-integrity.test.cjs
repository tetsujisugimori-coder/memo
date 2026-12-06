"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateMemberships, validateCollectionTree, sealPortableFiles, verifyPortableFiles } = require("./backup-bundle-utils.js");

test("portable manifests cover every payload byte before preview", async () => {
  const header = { format: "memo-nexus-backup", version: 6, exportedAt: "2026-12-06", coverage: { inventory: "sha256" } };
  const files = await sealPortableFiles([{ name:"manifest.json", content:JSON.stringify(header) },
    { name:"collections.json", content:"[]" }, { name:"assets/test.bin", content:new Blob([Uint8Array.of(1, 2, 3)]) }]);
  const entries = await Promise.all(files.map(async file => ({ name:file.name, data:new Uint8Array(await new Blob([file.content]).arrayBuffer()) })));
  await verifyPortableFiles(entries);
  await assert.rejects(verifyPortableFiles(entries.slice(0, -1)));
  await assert.rejects(verifyPortableFiles([...entries, entries[1]]));
  entries[2].data[0] ^= 1;
  await assert.rejects(verifyPortableFiles(entries), /SHA-256/);
});

test("restore validates complete parent chains and note references", () => {
  const root = { id:"root", parentId:null }, child = { id:"child", parentId:"root" }, leaf = { id:"leaf", parentId:"child" };
  const note = { collectionId:"leaf", tags:["tag"] };
  validateMemberships([note], [leaf, root, child], [{ id:"tag" }]);
  assert.throws(() => validateMemberships([note], [root], []), /所属/);
  assert.throws(() => validateMemberships([note], [root, child, leaf], []), /タグ/);
  for (const bad of [[child], [root, root], [leaf, child, { ...root, parentId:"leaf" }]]) {
    assert.throws(() => validateCollectionTree(bad), /不正/);
  }
});

test("strict inventory rejects an unrecognized note path even when counts are adjusted", () => {
  const { inspectPortableBackup } = require("./backup-bundle-utils.js");
  for (const notesCount of [0, 1]) {
    const manifest = { format: "memo-nexus-backup", version: 6, exportedAt: "2026-12-06",
      attachmentIdentity: 1, notesCount, assetsCount: 0, tagsCount: 0, collectionsCount: 0 };
    assert.throws(() => inspectPortableBackup([
      { name:"manifest.json", data:new TextEncoder().encode(JSON.stringify(manifest)) },
      { name:"Notes/one.md", data:new Uint8Array() }
    ]), /パス/);
  }
});
