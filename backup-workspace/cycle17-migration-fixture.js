import { emptyState } from "./archive.js";

export const fixtureNote = "synthetic-note";

export function fixtureState() {
  const state = emptyState();
  const date = 1700000000000;
  state.collections.push({ id: "synthetic-root", name: "合成コレクション", parentId: null, sortOrder: 0 });
  state.tags.push({ id: "synthetic-tag", name: "合成タグ" });
  state.notes.push({ id: fixtureNote, title: "合成原稿", body: "初期本文\n![合成添付](attachment://synthetic-asset)",
    collectionId: "synthetic-root", tags: ["synthetic-tag"], createdAt: date, updatedAt: date, revision: 1 });
  state.attachments.push({ id: "synthetic-asset", memoId: fixtureNote, fileName: "synthetic.bin", mimeType: "application/octet-stream",
    size: 4, blob: new Blob([Uint8Array.of(5, 17, 121, 219)], { type: "application/octet-stream" }) });
  state.theme = "dark";
  return state;
}
