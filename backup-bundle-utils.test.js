const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { buildManifest } = require("./local-sync-utils.js");
const { parseLocalNote, serializeLocalNote } = require("./local-markdown.js");
const { mergeTagDefinitionsFromNotes, normalizeTagDefinitions, tagColorFromId } = require("./tags.js");
const {
  BACKUP_FORMAT, BACKUP_VERSION, attachmentIdsToReplace, buildPortableBackupFiles, importedWins, isPortableBackup, parsePortableBackup
} = require("./backup-bundle-utils.js");
const { createGeometryBlock, serializeGeometryBlock } = require("./geometry-block-utils.js");
const { normalizeChartBlock, parseChartBlockLine, serializeChartBlock } = require("./chart-block-utils.js");
const { serializeImageBlock, splitImageBlocks } = require("./attachment-utils.js");

function entry(name, content) {
  return { name, data: typeof content === "string" ? new TextEncoder().encode(content) : content };
}

test("ZIPから読み取る原稿は省略された任意メタデータを持たない", () => {
  const markdown = serializeLocalNote({ id: "rescue", title: "救済する合成原稿" }, "本文")
    .replace(/^explanations:.*\n/m, "");
  const entries = [entry("manifest.json", JSON.stringify(manifest({ version: 2 }))),
    entry("collections.json", "[]"), entry("notes/rescue.md", markdown)];
  const { notes } = parsePortableBackup(entries, { parseNote: parseLocalNote, normalizeTagDefinitions });
  const { note } = notes[0];
  assert.equal(note.body, "本文");
  for (const field of ["source", "explanations", "fontSettings"]) assert.equal(Object.hasOwn(note, field), false);
});

test("新形式は6種類の添付ID・所有・原名・指定MIME・種類・本体と本文参照を保持する", () => {
  const formats = [
    ["png", "image/png", "image"], ["jpg", "image/jpeg", "image"],
    ["webp", "image/webp", "image"], ["gif", "image/gif", "image"],
    ["pdf", "application/pdf", "pdf"], ["txt", "text/plain; charset=UTF-8", "file"]
  ];
  const files = [
    entry("manifest.json", JSON.stringify(manifest({
      attachmentIdentity: 1, notesCount: formats.length, assetsCount: formats.length, tagsCount: 0, collectionsCount: 0
    }))),
    entry("collections.json", "[]"), entry("tags.json", "[]")
  ];
  const expected = [];
  for (const [index, [extension, mimeType, kind]] of formats.entries()) {
    const memoId = `fixture-${index}`;
    const id = `asset-${index}`;
    const body = `[添付](attachment://${id})`;
    const fileName = `${id}.${extension}`;
    const originalFileName = `合成資料 ${index}.${extension}`;
    const data = Uint8Array.of(index, 10, 20);
    const metadata = { id, fileName, originalFileName, mimeType, kind };
    files.push(entry(`notes/${memoId}.md`, serializeLocalNote({ id: memoId }, body, [metadata])));
    files.push(entry(`assets/${fileName}`, data));
    expected.push({ memoId, body, asset: { id, fileName: originalFileName, mimeType, kind, originalMimeKnown: true, data } });
  }
  const { notes } = parsePortableBackup(files, { parseNote: parseLocalNote, verifyInventory: true });
  assert.deepEqual(notes.map(({ note, attachments }) => ({ memoId: note.id, body: note.body, asset: attachments[0] })), expected);
  assert.throws(() => parsePortableBackup(files.filter(file => file.name !== "assets/asset-0.png"), {
    parseNote: parseLocalNote, verifyInventory: true
  }), /収録件数/);
  assert.equal(isPortableBackup(files.filter(file => file.name !== "manifest.json")), true);
  assert.throws(() => parsePortableBackup([entry("manifest.json", "{")], { parseNote: parseLocalNote }), /壊れています/);
});

test("旧形式は添付IDを安全に割り直し、推定MIMEを元MIMEとして扱わない", () => {
  const legacy = [
    entry("manifest.json", '{"format":"memo-nexus-backup","version":1,"exportedAt":"2026-08-15T00:00:00.000Z"}'),
    entry("notes/old.md", '---\nmemoNexusId: "old"\n---\n\n![旧](../assets/old.png)'),
    entry("assets/old.png", Uint8Array.of(1, 2, 3))
  ];
  const options = { parseNote: parseLocalNote, verifyInventory: true, idFactory: () => "new-id" };
  const [plan] = parsePortableBackup(legacy, options).notes;
  assert.equal(plan.note.body, "![旧](attachment://new-id)");
  assert.deepEqual(plan.attachments[0], {
    id: "new-id", fileName: "old.png", mimeType: "image/png", originalMimeKnown: false, kind: null, data: Uint8Array.of(1, 2, 3)
  });
  assert.throws(() => parsePortableBackup(legacy.slice(0, 2), options), /添付本体/);
});

function manifest(overrides = {}) {
  return { ...buildManifest({
    appVersion: "0.5.0", savedAt: "2026-08-15T00:00:00.000Z", exportedAt: "2026-08-15T00:00:00.000Z",
    notes: [], collections: [], assetsCount: 0
  }), ...overrides };
}

test("旧ZIPの汎用MIMEで画像の表示用の型と参照を復元し、元のMIMEは不明を維持する", () => {
  const note = { id: "legacy-mime", title: "Old export" };
  const declarations = [
    { id: "old-png", fileName: "old-png.png", mimeType: "application/octet-stream", kind: null },
    { id: "old-pdf", fileName: "old-pdf.pdf", mimeType: "application/octet-stream", kind: null },
    { id: "old-bin", fileName: "old-bin.bin", mimeType: "application/octet-stream", kind: null },
    { id: "known-bin", fileName: "known-bin.png", mimeType: "application/octet-stream", originalMimeKnown: true, kind: "file" }
  ];
  const files = [
    entry("manifest.json", '{"format":"memo-nexus-backup","version":6,"exportedAt":"2026-08-15T00:00:00.000Z"}'),
    entry("notes/memo.md", serializeLocalNote(note, "![Old](attachment://old-png)", declarations)),
    ...declarations.map(asset => entry("assets/" + asset.fileName, Uint8Array.of(1, 2, 3)))
  ];
  let next = 0;
  const [restored] = parsePortableBackup(files, { parseNote: parseLocalNote, verifyInventory: true, idFactory: () => `new-${++next}` }).notes;
  assert.equal(restored.note.body, "![Old](attachment://new-1)");
  assert.deepEqual(restored.attachments.map(asset => [asset.mimeType, asset.originalMimeKnown]), [
    ["image/png", false], ["application/pdf", false], ["application/octet-stream", false], ["application/octet-stream", true]
  ]);
});

test("タグバックアップ関連スクリプトのキャッシュ番号を更新する", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /tags\.js\?v=0\.5\.0-4/);
  assert.match(html, /local-sync-utils\.js\?v=0\.5\.0-16/);
  assert.match(html, /backup-bundle-utils\.js\?v=0\.5\.0-11/);
  assert.match(html, /app\.js\?v=0\.5\.0-\d+/);
});

test("完全バックアップはメモ個別のWebフォントIDをそのまま往復する", () => {
  const fontSettings = {
    enabled: true,
    titleFontId: "noto-serif-jp-web",
    titleFontSize: 26,
    bodyFontId: "noto-sans-jp-web",
    bodyFontSize: 17,
    headingFontId: "shippori-mincho-web",
    codeFontId: "jetbrains-mono-web",
    codeFontSize: 13
  };
  const markdown = serializeLocalNote({ id: "web-font-note", title: "Webフォント", fontSettings }, "本文");
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())),
    entry("collections.json", "[]"),
    entry("notes/web-font.md", markdown)
  ], { parseNote: parseLocalNote });
  assert.deepEqual(parsed.notes[0].note.fontSettings, fontSettings);
});

test("Memo Nexus形式ZIPの書き出しと復元で幾何学ブロック本文をそのまま保持する", () => {
  const geometryMarker = serializeGeometryBlock(createGeometryBlock("backup-round-trip"));
  const body = `前\n${geometryMarker}\n後`;
  const markdown = serializeLocalNote({ id: "geometry-backup", title: "幾何学バックアップ" }, body);
  const files = buildPortableBackupFiles({
    manifest: manifest(),
    collections: [],
    tagDefinitions: [],
    notePlans: [{ fileName: "geometry.md", markdown }],
    normalizeTagDefinitions
  });
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), {
    parseNote: parseLocalNote,
    normalizeTagDefinitions
  });
  assert.equal(parsed.notes[0].note.body, body);
});

test("Memo Nexus形式ZIPの書き出しと復元でグラフ種類を保持する", () => {
  const chartMarker = serializeChartBlock(normalizeChartBlock({
    id: "chart-backup", chartType: "pie", title: "内訳", unit: "件",
    items: [{ id: "a", label: "A", value: 2 }, { id: "b", label: "B", value: 3 }],
    appearance: { color: "#dc2626", showLegend: true, pieLabelMode: "value" }
  }));
  const body = `前\n${chartMarker}\n後`;
  const markdown = serializeLocalNote({ id: "chart-backup-note", title: "グラフバックアップ" }, body);
  const files = buildPortableBackupFiles({
    manifest: manifest(), collections: [], tagDefinitions: [], notePlans: [{ fileName: "chart.md", markdown }], normalizeTagDefinitions
  });
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), {
    parseNote: parseLocalNote, normalizeTagDefinitions
  });
  const restored = parseChartBlockLine(parsed.notes[0].note.body.split("\n").find((line) => line.includes("memo-nexus:chart-block")));
  assert.equal(restored.chartType, "pie");
  assert.deepEqual(restored.items.map((item) => item.id), ["a", "b"]);
  assert.equal(restored.appearance.pieLabelMode, "value");
});

for (const showDataTable of [true, false]) test(`Markdown・ZIP復元でデータ表設定と元データを保持する: ${showDataTable}`, () => {
  const chart = normalizeChartBlock({ id: "data-table-backup", chartType: "combo", title: "比較", unit: "万円",
    items: [{ id: "a", label: "同名" }, { id: "b", label: "同名" }],
    series: [{ id: "s1", name: "同名", values: [Number.MAX_VALUE, Number.MIN_VALUE] }, { id: "s2", name: "同名", values: [-1.23, 0] }],
    appearance: { showDataTable, comboLineSeriesId: "s2", comboAxisMode: "dual", comboSecondaryUnit: "%" } });
  const body = serializeChartBlock(chart);
  const markdown = serializeLocalNote({ id: "table-backup", title: "表表示" }, body);
  assert.deepEqual(parseChartBlockLine(parseLocalNote(markdown).body), chart);
  const files = buildPortableBackupFiles({ manifest: manifest(), collections: [], tagDefinitions: [],
    notePlans: [{ fileName: "table.md", markdown }], normalizeTagDefinitions });
  const parsed = parsePortableBackup(files.map(file => entry(file.name, file.content)), { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.equal(parsed.notes[0].note.body, body);
  assert.deepEqual(parseChartBlockLine(parsed.notes[0].note.body), chart);
});

test("Memo Nexus形式ZIPの書き出しと復元で画像ブロック配置コメントを保持する", () => {
  const body = [
    "<!-- memo-nexus:image-block -->",
    "<!-- memo-nexus:image-align:left -->",
    "![図](attachment://asset-1)",
    "<!-- memo-nexus:image-caption -->",
    "説明文",
    "<!-- /memo-nexus:image-block -->"
  ].join("\n");
  const markdown = serializeLocalNote({ id: "image-alignment-backup", title: "画像配置" }, body);
  const files = buildPortableBackupFiles({
    manifest: manifest(),
    collections: [],
    tagDefinitions: [],
    notePlans: [{ fileName: "image-alignment.md", markdown }],
    normalizeTagDefinitions
  });
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), {
    parseNote: parseLocalNote,
    normalizeTagDefinitions
  });
  assert.equal(parsed.notes[0].note.body, body);
});

test("ZIP出力・復元でUTCの作成・更新時刻の瞬間を変更しない", () => {
  const note = {
    id: "date-note",
    title: "日付境界",
    body: "本文",
    createdAt: "2026-08-19T23:19:22.291Z",
    localCreatedAt: "2026-08-20T00:00:00.000Z",
    updatedAt: "2026-08-20T01:00:00.000Z",
    bodyUpdatedAt: "2026-08-20T00:30:00.000Z",
    localSavedAt: "2026-08-20T02:00:00.000Z"
  };
  const markdown = serializeLocalNote(note, note.body);
  const files = buildPortableBackupFiles({
    manifest: manifest(),
    collections: [],
    tagDefinitions: [],
    notePlans: [{ fileName: "date-note.md", markdown, updatedAt: note.updatedAt }],
    normalizeTagDefinitions
  });
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), {
    parseNote: parseLocalNote,
    normalizeTagDefinitions
  });
  const restored = parsed.notes[0].note;
  assert.equal(restored.createdAt, note.createdAt);
  assert.equal(restored.localCreatedAt, note.localCreatedAt);
  assert.equal(restored.updatedAt, note.updatedAt);
  assert.equal(restored.bodyUpdatedAt, note.bodyUpdatedAt);
  assert.equal(restored.localSavedAt, note.localSavedAt);
});

test("タグ定義の正規化処理がないバックアップ生成は明示的に失敗する", () => {
  assert.throws(
    () => buildPortableBackupFiles({ manifest: manifest(), tagDefinitions: [{ id: "ai", name: "AI" }] }),
    /タグ定義の正規化処理が指定されていないため、安全なバックアップを生成できません/
  );
});

test("正規化処理を通したタグ定義0件は空のtags.jsonとして保存する", () => {
  const files = buildPortableBackupFiles({ manifest: manifest(), tagDefinitions: [], normalizeTagDefinitions });
  const tagsFile = files.find((file) => file.name === "tags.json");
  assert.ok(tagsFile);
  assert.deepEqual(JSON.parse(tagsFile.content), []);
});

test("v5バックアップはローカル保存と共通の論理構造を出力する", () => {
  const note = {
    id: "note-1", title: "日本語メモ", body: "![図](attachment://asset-1)", collectionId: "child",
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z",
    isFlagged: true, deletedAt: null, tags: [" Work ", "work", "資料", null, undefined], explanations: [{ text: "説明" }]
  };
  const markdown = serializeLocalNote(note, note.body, [{ id: "asset-1", fileName: "asset-1.png", mimeType: "image/png", kind: "image" }]);
  const files = buildPortableBackupFiles({
    manifest: manifest(), collections: [{ id: "child", name: "子", parentId: "root", sortOrder: 1 }],
    tagDefinitions: [{ id: "unused", name: "未使用", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z" }],
    notePlans: [{ fileName: "日本語--note-1.md", markdown }], assetPlans: [{ fileName: "asset-1.png", data: Uint8Array.of(1, 2) }],
    normalizeTagDefinitions
  });
  assert.deepEqual(files.map((file) => file.name), ["manifest.json", "collections.json", "tags.json", "notes/日本語--note-1.md", "assets/asset-1.png"]);
  assert.deepEqual(JSON.parse(files[2].content), [{ id: "unused", name: "未使用", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z", color: tagColorFromId("unused") }]);
  assert.match(files[0].content, new RegExp(`"format": "${BACKUP_FORMAT}"`));
  assert.match(files[0].content, new RegExp(`"version": ${BACKUP_VERSION}`));
  assert.equal(BACKUP_VERSION, 6);
  assert.equal(JSON.parse(files[0].content).formatVersion, 6);
  assert.match(markdown, /tags: \["work","資料"\]/);
  assert.match(markdown, /attachments: \[\{"id":"asset-1"/);
});

test("ZIP往復でタグを保持し、タグなし旧メモは空配列として復元する", () => {
  const taggedMarkdown = serializeLocalNote({ id: "tagged", title: "タグ付き", tags: ["Alpha", " ALPHA ", "資料", null, undefined], updatedAt: "2026-08-02T00:00:00.000Z" }, "本文");
  const legacyMarkdown = "---\nmemoNexusId: \"legacy\"\ntitle: \"旧形式\"\nupdatedAt: \"2026-08-02T00:00:00.000Z\"\n---\n\n本文";
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())), entry("collections.json", "[]"),
    entry("notes/tagged.md", taggedMarkdown), entry("notes/legacy.md", legacyMarkdown)
  ], { parseNote: parseLocalNote, normalizeTagDefinitions });
  const byId = new Map(parsed.notes.map((plan) => [plan.note.id, plan.note]));
  assert.deepEqual(byId.get("tagged").tags, ["alpha", "資料"]);
  assert.deepEqual(byId.get("legacy").tags, []);
});

test("tags.jsonは未使用タグを含め、ID・表示名・日時を往復する", () => {
  const sourceDefinitions = [
    { id: " AI ", name: " AI ", color: "#3f7fa6", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z" },
    { id: "unused", name: "未使用", createdAt: "2026-08-03T00:00:00.000Z", updatedAt: "2026-08-04T00:00:00.000Z" }
  ];
  const expectedDefinitions = [
    { id: "ai", name: "AI", color: "#3f7fa6", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z" },
    { id: "unused", name: "未使用", color: tagColorFromId("unused"), createdAt: "2026-08-03T00:00:00.000Z", updatedAt: "2026-08-04T00:00:00.000Z" }
  ];
  const files = buildPortableBackupFiles({ manifest: manifest(), tagDefinitions: sourceDefinitions, normalizeTagDefinitions });
  assert.deepEqual(JSON.parse(files.find((file) => file.name === "tags.json").content), expectedDefinitions);
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.equal(parsed.tagsFilePresent, true);
  assert.deepEqual(parsed.tags, expectedDefinitions);
  assert.equal(parsed.tags.find((tag) => tag.id === "ai").name, "AI");
  assert.equal(parsed.tags.find((tag) => tag.id === "unused").name, "未使用");
});

test("破損・重複タグ定義を安全にスキップする", () => {
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())),
    entry("collections.json", "[]"),
    entry("tags.json", JSON.stringify([
      { id: "", name: "空" },
      { id: "AI", name: "AI", createdAt: "invalid", updatedAt: "invalid" },
      { id: "ai", name: "重複" },
      null
    ]))
  ], { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.deepEqual(parsed.tags, [{ id: "ai", name: "AI", color: tagColorFromId("ai"), createdAt: null, updatedAt: null }]);
  assert.deepEqual(parsed.skipped, ["tags.json:1", "tags.json:3", "tags.json:4"]);
});

test("完全バックアップは有効色を維持し、色なし・不正色を自動色で復元する", () => {
  const source = [
    { id: "valid", name: "有効", color: "#8064a2" },
    { id: "legacy", name: "旧形式" },
    { id: "unsafe", name: "不正", color: "rgba(0,0,0,0)" }
  ];
  const files = buildPortableBackupFiles({ manifest: manifest(), tagDefinitions: source, normalizeTagDefinitions });
  const parsed = parsePortableBackup(files.map((file) => entry(file.name, file.content)), { parseNote: parseLocalNote, normalizeTagDefinitions });
  const colors = new Map(parsed.tags.map((tag) => [tag.id, tag.color]));
  assert.equal(colors.get("valid"), "#8064a2");
  assert.equal(colors.get("legacy"), tagColorFromId("legacy"));
  assert.equal(colors.get("unsafe"), tagColorFromId("unsafe"));
});

test("tags.jsonがないv1バックアップはメモタグから定義を冪等に補完できる", () => {
  const markdown = serializeLocalNote({ id: "legacy", title: "旧形式", tags: ["AI", "ai", "資料"] }, "本文");
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify({ ...manifest(), version: 1, formatVersion: 1 })),
    entry("collections.json", "[]"),
    entry("notes/legacy.md", markdown)
  ], { parseNote: parseLocalNote, normalizeTagDefinitions });
  const first = mergeTagDefinitionsFromNotes(parsed.tags, parsed.notes.map((plan) => plan.note), "2026-08-16T00:00:00.000Z");
  const second = mergeTagDefinitionsFromNotes(first, parsed.notes.map((plan) => plan.note), "2026-08-17T00:00:00.000Z");
  assert.equal(parsed.tagsFilePresent, false);
  assert.equal(parsed.sourceVersion, 1);
  assert.equal(parsed.manifest.version, 6);
  assert.equal(parsed.manifest.formatVersion, 6);
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((tag) => [tag.id, tag.name]), [["ai", "ai"], ["資料", "資料"]]);
});

test("v2バックアップは本文・コレクション・タグ・添付を保ってv5へ移行する", () => {
  const body = serializeImageBlock([{ id: "old-image", alt: "旧画像" }]);
  const markdown = serializeLocalNote(
    { id: "legacy-v2", title: "旧資料", collectionId: "archive", tags: ["history"] }, body,
    [{ id: "old-image", fileName: "old-image.png", mimeType: "image/png", kind: "image" }]
  );
  const collection = { id: "archive", name: "資料庫", parentId: null, sortOrder: 1, isSystem: false, createdAt: null, updatedAt: null };
  const tag = { id: "history", name: "歴史", color: tagColorFromId("history"), createdAt: null, updatedAt: null };
  const bytes = Uint8Array.of(1, 2, 3);
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest({ version: 2, formatVersion: 2 }))),
    entry("collections.json", JSON.stringify([collection])),
    entry("tags.json", JSON.stringify([tag])),
    entry("notes/legacy-v2.md", markdown),
    entry("assets/old-image.png", bytes)
  ], { parseNote: parseLocalNote, normalizeTagDefinitions, idFactory: () => "new-image" });
  assert.equal(parsed.sourceVersion, 2);
  assert.equal(parsed.manifest.version, 6);
  assert.equal(parsed.manifest.formatVersion, 6);
  assert.deepEqual(parsed.collections, [collection]);
  assert.deepEqual(parsed.tags, [tag]);
  assert.equal(parsed.notes[0].note.collectionId, "archive");
  assert.deepEqual(parsed.notes[0].note.tags, ["history"]);
  assert.equal(parsed.notes[0].note.body, body.replace("attachment://old-image", "attachment://new-image"));
  assert.equal(splitImageBlocks(parsed.notes[0].note.body)[0].images[0].figureMetadata, undefined);
  assert.doesNotMatch(parsed.notes[0].note.body, /figure-metadata/);
  assert.equal(parsed.notes[0].attachments[0].id, "new-image");
  assert.deepEqual(parsed.notes[0].attachments[0].data, bytes);
  assert.equal(parsed.notes[0].attachmentsComplete, true);
});

test("v3バックアップのmanifestは本文を変更せずv5へ移行する", () => {
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest({ version: 3, formatVersion: 3 }))),
    entry("collections.json", "[]"),
    entry("tags.json", "[]")
  ], { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.equal(parsed.sourceVersion, 3);
  assert.equal(parsed.manifest.version, 6);
  assert.equal(parsed.manifest.formatVersion, 6);
});

test("v6以上のバックアップは新しい形式として拒否する", () => {
  for (const version of [7, 8]) {
    assert.throws(() => parsePortableBackup([
      entry("manifest.json", JSON.stringify(manifest({ version })))
    ], { parseNote: parseLocalNote }), {
      message: "このバックアップは新しいMemo-Nexus形式です。より新しいアプリで開いてください"
    });
  }
});

test("ZIP往復で解説アンカーコメントを含む本文がそのまま保持される", () => {
  const anchor = "<!-- memo-nexus:explanation id=\"backup-1\" -->";
  const note = {
    id: "note-100",
    title: "解説アンカー保存",
    body: `本文${anchor}の後`,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-02T00:00:00.000Z",
    explanations: [{ id: "backup-1", target: "本文", type: "補足", body: "固定メモ", updatedAt: "2026-08-02T00:00:00.000Z" }]
  };
  const markdown = serializeLocalNote(note, note.body, []);
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())),
    entry("collections.json", "[]"),
    entry("notes/note-100.md", markdown)
  ], { parseNote: parseLocalNote, idFactory: () => "new-id" });
  assert.equal(parsed.notes.length, 1);
  assert.equal(parsed.notes[0].note.body.includes(anchor), true);
  assert.equal(parsed.notes[0].note.explanations?.[0]?.id, "backup-1");
});

test("完全バックアップは未分類フォールバックに必要なメモを、collections破損時も解析する", () => {
  const markdown = serializeLocalNote({ id: "note-1", title: "救済", updatedAt: "2026-08-02T00:00:00.000Z" }, "本文");
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())), entry("collections.json", "壊れたJSON"), entry("notes/rescue.md", markdown)
  ], { parseNote: parseLocalNote, idFactory: () => "new-asset" });
  assert.equal(parsed.notes.length, 1);
  assert.deepEqual(parsed.collections, []);
  assert.deepEqual(parsed.skipped, ["collections.json"]);
});

test("本文にないPDF添付もfront matterから復元対象にする", () => {
  const markdown = serializeLocalNote(
    { id: "note-1", title: "PDF", updatedAt: "2026-08-02T00:00:00.000Z" }, "本文",
    [{ id: "pdf-1", fileName: "pdf-1.pdf", mimeType: "application/pdf", kind: "pdf" }]
  );
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())), entry("collections.json", "[]"), entry("notes/pdf.md", markdown), entry("assets/pdf-1.pdf", Uint8Array.of(37, 80, 68, 70))
  ], { parseNote: parseLocalNote, idFactory: () => "new-pdf" });
  assert.equal(parsed.notes[0].attachments[0].mimeType, "application/pdf");
  assert.equal(parsed.notes[0].attachments[0].kind, "pdf");
});

test("添付が一部欠損したメモは既存添付を置換対象にしない", () => {
  const imageMarkdown = serializeLocalNote(
    { id: "image-note", title: "画像", updatedAt: "2026-08-02T00:00:00.000Z" }, "![A](attachment://image-a)\n![C](attachment://image-c)",
    [{ id: "image-a", fileName: "image-a.png", mimeType: "image/png", kind: "image" }, { id: "image-c", fileName: "image-c.png", mimeType: "image/png", kind: "image" }]
  );
  const pdfMarkdown = serializeLocalNote(
    { id: "pdf-note", title: "PDF", updatedAt: "2026-08-02T00:00:00.000Z" }, "本文",
    [{ id: "pdf-a", fileName: "pdf-a.pdf", mimeType: "application/pdf", kind: "pdf" }]
  );
  const fullMarkdown = serializeLocalNote(
    { id: "full-note", title: "完全", updatedAt: "2026-08-02T00:00:00.000Z" }, "![A](attachment://full-a)",
    [{ id: "full-a", fileName: "full-a.png", mimeType: "image/png", kind: "image" }]
  );
  const plainMarkdown = serializeLocalNote({ id: "plain-note", title: "通常", updatedAt: "2026-08-02T00:00:00.000Z" }, "本文");
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())), entry("collections.json", "[]"),
    entry("notes/image.md", imageMarkdown), entry("assets/image-a.png", Uint8Array.of(1)),
    entry("notes/pdf.md", pdfMarkdown), entry("notes/full.md", fullMarkdown), entry("assets/full-a.png", Uint8Array.of(1)),
    entry("notes/plain.md", plainMarkdown)
  ], { parseNote: parseLocalNote, idFactory: (() => { let index = 0; return () => `new-${++index}`; })() });
  const byId = new Map(parsed.notes.map((plan) => [plan.note.id, plan]));
  assert.equal(byId.get("image-note").attachmentsComplete, false);
  assert.equal(byId.get("image-note").attachments.length, 1);
  assert.equal(byId.get("image-note").attachmentTotal, 2);
  assert.equal(byId.get("pdf-note").attachmentsComplete, false);
  assert.equal(byId.get("full-note").attachmentsComplete, true);
  assert.equal(byId.get("full-note").attachments.length, 1);
  assert.equal(byId.get("plain-note").attachmentsComplete, true);
  const existing = new Map([
    ["image-note", [{ id: "image-a" }, { id: "image-b" }, { id: "image-c" }]],
    ["pdf-note", [{ id: "pdf-a" }]],
    ["full-note", [{ id: "old-full" }]],
    ["plain-note", []]
  ]);
  assert.deepEqual(attachmentIdsToReplace(parsed.notes, existing), ["old-full"]);
});

test("manifestの欠損・破損・未知形式は完全バックアップとして安全に中止する", () => {
  assert.equal(isPortableBackup([entry("notes/a.md", "本文")]), false);
  assert.throws(() => parsePortableBackup([entry("manifest.json", "{")], { parseNote: parseLocalNote }), /manifest/);
  assert.throws(() => parsePortableBackup([entry("manifest.json", JSON.stringify({ ...manifest(), format: "other" }))], { parseNote: parseLocalNote }), /形式/);
});

test("ID衝突ではimport側のupdatedAtが厳密に新しい場合だけ採用する", () => {
  assert.equal(importedWins({ updatedAt: "2026-08-02T00:00:00.000Z" }, { updatedAt: "2026-08-03T00:00:00.000Z" }), true);
  assert.equal(importedWins({ updatedAt: "2026-08-03T00:00:00.000Z" }, { updatedAt: "2026-08-02T00:00:00.000Z" }), false);
  assert.equal(importedWins({ updatedAt: "2026-08-03T00:00:00.000Z" }, { updatedAt: "2026-08-03T00:00:00.000Z" }), false);
  assert.equal(importedWins({ updatedAt: "2026-08-03T00:00:00.000Z" }, { updatedAt: "不正な日時" }), false);
  assert.equal(importedWins({ updatedAt: null }, { updatedAt: null }), false);
});

test("重複するZIPパス・メモID・コレクションIDは計画前に中止する", () => {
  const header = entry("manifest.json", JSON.stringify(manifest()));
  const markdown = serializeLocalNote({ id: "same-id", title: "同名", updatedAt: "2026-08-02T00:00:00.000Z" }, "本文");
  const options = { parseNote: parseLocalNote, normalizeTagDefinitions };
  assert.throws(() => parsePortableBackup([header, header], options), /同じパス/);
  assert.throws(() => parsePortableBackup([
    header, entry("notes/a.md", markdown), entry("notes/b.md", markdown)
  ], options), /メモIDが重複/);
  assert.throws(() => parsePortableBackup([
    header, entry("collections.json", JSON.stringify([{ id: "c", name: "A" }, { id: "c", name: "B" }]))
  ], options), /コレクションIDが重複/);
  assert.throws(() => parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest({ version: BACKUP_VERSION + 1 })))
  ], options), /新しいMemo-Nexus形式/);
});

test("同じタイトルでも異なるメモIDを別々に解析する", () => {
  const parsed = parsePortableBackup([
    entry("manifest.json", JSON.stringify(manifest())),
    entry("notes/a.md", serializeLocalNote({ id: "first-id", title: "同じタイトル" }, "一つ目")),
    entry("notes/b.md", serializeLocalNote({ id: "second-id", title: "同じタイトル" }, "二つ目"))
  ], { parseNote: parseLocalNote, normalizeTagDefinitions });
  assert.deepEqual(parsed.notes.map((item) => [item.note.id, item.note.title]), [
    ["first-id", "同じタイトル"], ["second-id", "同じタイトル"]
  ]);
});

test("完全バックアップの目録と実読込でメモパスの大文字小文字判定を統一する", () => {
  const header = entry("manifest.json", JSON.stringify(manifest({ attachmentIdentity: 1, notesCount: 1, assetsCount: 0, collectionsCount: 0, tagsCount: 0 })));
  const metadata = [entry("collections.json", "[]"), entry("tags.json", "[]")];
  const markdown = serializeLocalNote({ id: "fixture", title: "合成" }, "本文", []);
  for (const verifyInventory of [true, false]) {
    const options = { parseNote: parseLocalNote, normalizeTagDefinitions, verifyInventory };
    const restored = parsePortableBackup([header, ...metadata, entry("notes/fixture.MD", markdown)], options);
    assert.deepEqual(restored.notes.map(plan => plan.note.id), ["fixture"]);
    assert.throws(() => parsePortableBackup([header, ...metadata, entry("Notes/fixture.md", markdown)], options), /メモ収録パス/);
    const emptyHeader = entry("manifest.json", JSON.stringify(manifest({ attachmentIdentity: 1, notesCount: 0, assetsCount: 0, collectionsCount: 0, tagsCount: 0 })));
    assert.throws(() => parsePortableBackup([emptyHeader, ...metadata, entry("notes/.md", markdown)], options), /メモ収録パス/);
  }
});

test("新形式では収録件数が一致しても不正・重複メタデータの読込欠落を拒否する", () => {
  const cases = [
    { collections: [null], tags: [], key: "collectionsCount" },
    { collections: [], tags: [null], key: "tagsCount" },
    { collections: [], tags: [{ id: "TAG", name: "TAG" }, { id: "tag", name: "tag" }], key: "tagsCount" }
  ];
  for (const { collections, tags, key } of cases) {
    const files = [entry("manifest.json", JSON.stringify(manifest({ attachmentIdentity: 1, notesCount: 0, assetsCount: 0, collectionsCount: collections.length, tagsCount: tags.length }))),
      entry("collections.json", JSON.stringify(collections)), entry("tags.json", JSON.stringify(tags))];
    assert.throws(() => parsePortableBackup(files, { parseNote: parseLocalNote, normalizeTagDefinitions }), new RegExp(`読込件数.*${key}`));
  }
});

test("旧形式の明示的救済を維持し、完全検証では既知のメモ件数欠落を拒否する", () => {
  const files = [entry("manifest.json", JSON.stringify(manifest({ version: 1, notesCount: 1 }))),
    entry("notes/invalid.md", "IDを持たない本文")];
  assert.throws(() => parsePortableBackup(files, { parseNote: parseLocalNote, normalizeTagDefinitions, verifyInventory: true }), /読込件数.*notesCount/);
  const rescued = parsePortableBackup(files, { parseNote: parseLocalNote, normalizeTagDefinitions, verifyInventory: false });
  assert.deepEqual(rescued.notes, []);
  assert.ok(rescued.skipped.includes("notes/invalid.md"));
});
