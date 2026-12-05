const test = require("node:test");
const assert = require("node:assert/strict");
const { crc32 } = require("node:zlib");
const { buildMemoExportBundle } = require("./attachment-utils.js");
const { buildMarkdownBundleImport, parseStoredZipEntries } = require("./markdown-bundle-utils.js");
const { parseLocalNote, serializeLocalNote } = require("./local-markdown.js");

function u16(value) { return Uint8Array.from([value & 255, value >>> 8 & 255]); }
function u32(value) { return Uint8Array.from([value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 & 255]); }
function concat(parts) { const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let offset = 0; parts.forEach((part) => { result.set(part, offset); offset += part.length; }); return result; }
function storedZip(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = encoder.encode(name);
    const body = typeof data === "string" ? encoder.encode(data) : data;
    const fields = [u16(20), u16(0x0800), u16(0), u16(0), u16(0),
      u32(crc32(body)), u32(body.length), u32(body.length), u16(nameBytes.length), u16(0)];
    const local = concat([u32(0x04034b50), ...fields, nameBytes, body]);
    locals.push(local);
    central.push(concat([u32(0x02014b50), u16(20), ...fields, u16(0), u16(0),
      u16(0), u32(0), u32(offset), nameBytes]));
    offset += local.length;
  }
  const directory = concat(central);
  return concat([...locals, directory, u32(0x06054b50), u16(0), u16(0), u16(files.length),
    u16(files.length), u32(directory.length), u32(offset), u16(0)]);
}

test("Memo-Nexusの無圧縮ZIPエントリを安全に読み取る", () => {
  const zip = storedZip([["記事/記事.md", "本文"], ["記事/attachments/photo.png", Uint8Array.from([1, 2, 3])]]);
  const entries = parseStoredZipEntries(zip);
  assert.deepEqual(entries.map((entry) => entry.name), ["記事/記事.md", "記事/attachments/photo.png"]);
  assert.throws(() => parseStoredZipEntries(storedZip([["../outside.md", "x"]])), /安全でないパス/);
});

test("ZIPの破損、切断、ローカルと中央の不一致、正規化後の重複を拒否する", () => {
  const zip = storedZip([["n.md", "text"]]);
  const badBody = zip.slice();
  badBody[34] ^= 1;
  assert.throws(() => parseStoredZipEntries(badBody), /CRC/);
  const badLocalName = zip.slice();
  badLocalName[30] ^= 1;
  assert.throws(() => parseStoredZipEntries(badLocalName), /ファイル名/);
  assert.throws(() => parseStoredZipEntries(zip.subarray(0, -1)), /中央ディレクトリ/);
  assert.throws(() => parseStoredZipEntries(storedZip([["n.md", "a"], ["./n.md", "b"]])), /同じパス/);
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
