"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

globalThis.MemoNexusAttachmentUtils = require("../attachment-utils.js");
globalThis.MemoNexusBackupBundleUtils = require("../backup-bundle-utils.js");
globalThis.MemoNexusNoteConflictStore = require("../note-conflict-store.js");

async function main() {
  assert.equal(process.argv.length, 3, "usage: node scripts/build-sync-fixture.cjs <new directory>");
  const output = path.resolve(process.argv[2]);
  const { decode, emptyState, encode, sha } = await import("../backup-workspace/archive.js");
  const state = emptyState();
  const stamp = Date.UTC(2000, 0, 1);
  for (let index = 0; index < 6; index++) {
    state.collections.push({ id: "trial-root-" + index, name: "試験ルート " + (index + 1), parentId: null });
  }
  for (let index = 0; index < 26; index++) {
    state.collections.push({
      id: "fixture-col-" + index,
      name: "合成コレクション " + (index + 1),
      parentId: state.collections[index].id,
    });
  }
  for (let index = 0; index < 11; index++) {
    state.tags.push({ id: "trial-tag-" + index, name: "合成タグ " + (index + 1) });
  }
  for (let index = 0; index < 659; index++) {
    const id = "trial-note-" + index;
    const asset = "trial-asset-" + index;
    const attachment = index < 77;
    state.notes.push({
      id, title: "合成メモ " + (index + 1),
      body: "合成本文 " + (index + 1) + (attachment ? "\n\n[添付](attachment://" + asset + ")" : ""),
      collectionId: state.collections[index % state.collections.length].id,
      tags: [state.tags[index % state.tags.length].id],
      revision: 1, createdAt: stamp, updatedAt: stamp,
      ...(index >= 592 ? { deletedAt: stamp } : {}),
    });
    if (attachment) {
      const blob = new Blob([Uint8Array.of(0, index, 255, 10), "合成添付 " + index], { type: "application/octet-stream" });
      state.attachments.push({
        id: asset, memoId: id, fileName: asset + ".bin", mimeType: blob.type, size: blob.size, blob,
      });
    }
  }
  state["note-tombstones"].push({
    noteId: "trial-permanently-deleted", deletionId: "trial-deletion-1", deletedAt: stamp, schemaVersion: 1,
  });
  const coverage = {
    stores: true, soleClient: true, draftsStable: true, settingsStable: true,
    externalSettled: true, ownerQuiescent: true, draftAssetsComplete: true,
  };
  const bundle = await encode(state, coverage, "sync-trial-fixture-v1");
  const { manifest } = await decode(bundle);
  assert.equal(manifest.inventory.length, 85);
  await fs.mkdir(output);
  await fs.writeFile(path.join(output, "trial.mnbackup"), Buffer.from(await bundle.arrayBuffer()), { flag: "wx" });
  await fs.writeFile(path.join(output, "fixture.json"),
    JSON.stringify({ synthetic: true, sha256: await sha(bundle), bytes: bundle.size, ...manifest }, null, 2) + "\n",
    { flag: "wx" });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
