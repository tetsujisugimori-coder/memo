const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMemoExportBundle } = require("./attachment-utils.js");
const { buildMarkdownBundleImport, crc32, parseStoredZipEntries } = require("./markdown-bundle-utils.js");
const { parseLocalNote, serializeLocalNote } = require("./local-markdown.js");

function u16(value) { return Uint8Array.from([value & 255, value >>> 8 & 255]); }
function u32(value) { return Uint8Array.from([value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 & 255]); }
function concat(parts) { const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let offset = 0; parts.forEach((part) => { result.set(part, offset); offset += part.length; }); return result; }
function storedZip(files) {
  const encoder = new TextEncoder();
  const local = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = encoder.encode(name);
    const body = typeof data === "string" ? encoder.encode(data) : data;
    const header = [u16(20), u16(0x0800), u16(0), u16(0), u16(0), u32(crc32(body)), u32(body.length), u32(body.length), u16(nameBytes.length), u16(0)];
    const record = concat([u32(0x04034b50), ...header, nameBytes, body]);
    local.push(record);
    central.push(concat([u32(0x02014b50), u16(20), ...header, u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes]));
    offset += record.length;
  }
  const directory = concat(central);
  return concat([...local, directory, u32(0x06054b50), u32(0), u16(files.length), u16(files.length), u32(directory.length), u32(offset), u16(0)]);
}

test("Memo-Nexusの無圧縮ZIPエントリを安全に読み取る", () => {
  const zip = storedZip([["記事/記事.md", "本文"], ["記事/attachments/photo.png", Uint8Array.from([1, 2, 3])]]);
  const entries = parseStoredZipEntries(zip);
  assert.deepEqual(entries.map((entry) => entry.name), ["記事/記事.md", "記事/attachments/photo.png"]);
  assert.throws(() => parseStoredZipEntries(storedZip([["../outside.md", "x"]])), /安全でないパス/);
});

test("CRC・切断・サイズ・ローカルと中央の名前の不一致を読み込み前に拒否する", () => {
  const archive = storedZip([["memo.md", "本文"]]);
  const view = new DataView(archive.buffer);
  const central = view.getUint32(archive.length - 6, true);
  const damages = [
    [30 + "memo.md".length, /CRC/],
    [18, /ヘッダと中央/],
    [central + 20, /無圧縮/],
    [central + 46, /名前またはサイズ/]
  ];
  for (const [offset, error] of damages) {
    const damaged = archive.slice();
    damaged[offset] ^= 1;
    assert.throws(() => parseStoredZipEntries(damaged), error);
  }
  assert.throws(() => parseStoredZipEntries(archive.slice(0, -1)), /途中で切れ/);
  assert.throws(() => parseStoredZipEntries(archive.slice(0, 14)), /途中で切れ/);
});

test("同名・正規化後の重複とファイル／ディレクトリの衝突を拒否する", () => {
  for (const paths of [["memo.md", "memo.md"], ["Memo.md", "memo.md"], ["./memo.md", "memo.md"], ["文書", "文書/note.md"]]) {
    const archive = storedZip(paths.map(path => [path, "x"]));
    assert.throws(() => parseStoredZipEntries(archive), /衝突/);
  }
});

test("画像ブロックを書き出して再取り込みしてもローカル参照と位置を維持する", async () => {
  const bundle = buildMemoExportBundle({
    markdownPath: "記事.md",
    markdownContent: "前\n\n<!-- memo-nexus:image-block -->\n![図](attachment://image-id)\n<!-- /memo-nexus:image-block -->\n\n後",
    attachments: [{ id: "image-id", kind: "image", fileName: "図.png", blob: new Blob(["png"], { type: "image/png" }) }]
  });
  const entries = await Promise.all(bundle.files.map(async (file) => ({
    name: file.name,
    data: typeof file.content === "string" ? new TextEncoder().encode(file.content) : new Uint8Array(await file.content.arrayBuffer())
  })));
  const [plan] = buildMarkdownBundleImport(entries, () => "restored-image-id");
  assert.equal(plan.attachments.length, 1);
  assert.equal(plan.attachments[0].mimeType, "image/png");
  assert.match(plan.body, /前[\s\S]*attachment:\/\/restored-image-id[\s\S]*後/);
  assert.doesNotMatch(plan.body, /<attachments\//);
});

test("画像ブロック配置コメントはMarkdown書き出しと再取り込みで保持される", async () => {
  const bundle = buildMemoExportBundle({
    markdownPath: "配置.md",
    markdownContent: "<!-- memo-nexus:image-block -->\n<!-- memo-nexus:image-align:right -->\n![図](attachment://image-id)\n<!-- /memo-nexus:image-block -->",
    attachments: [{ id: "image-id", kind: "image", fileName: "図.png", blob: new Blob(["png"], { type: "image/png" }) }]
  });
  assert.match(bundle.files[0].content, /<!-- memo-nexus:image-align:right -->/);
  assert.match(bundle.files[0].content, /!\[図\]\(<attachments\/図\.png>\)/);
  const entries = await Promise.all(bundle.files.map(async (file) => ({
    name: file.name,
    data: typeof file.content === "string" ? new TextEncoder().encode(file.content) : new Uint8Array(await file.content.arrayBuffer())
  })));
  const [plan] = buildMarkdownBundleImport(entries, () => "restored-image-id");
  assert.match(plan.body, /<!-- memo-nexus:image-align:right -->/);
  assert.match(plan.body, /attachment:\/\/restored-image-id/);
});

test("通常Markdown ZIPのfront matterタグを取り込み経路へ渡せる", () => {
  const markdown = serializeLocalNote({ id: "source", title: "タグ付き", tags: ["AI", "資料"] }, "本文");
  const [plan] = buildMarkdownBundleImport([{ name: "タグ付き.md", data: new TextEncoder().encode(markdown) }]);
  const parsed = parseLocalNote(plan.body);
  assert.equal(parsed.metadata.title, "タグ付き");
  assert.deepEqual(parsed.metadata.tags, ["ai", "資料"]);
  assert.equal(parsed.body, "本文");
});

test("Markdown ZIPの収録対象画像が欠けている場合は書き込み計画を作らない", () => {
  const entries = parseStoredZipEntries(storedZip([["memo.md", "![画像](<attachments/photo.png>)"]]));
  assert.throws(() => buildMarkdownBundleImport(entries), /添付本体/);
});
