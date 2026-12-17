(function initMarkdownBundleUtils(globalScope) {
  "use strict";

  const MAX_IMPORT_ZIP_BYTES = 100 * 1024 * 1024;
  const IMAGE_MIME_BY_EXTENSION = new Map([
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"],
    ["gif", "image/gif"]
  ]);

  function readU16(view, offset) { return view.getUint16(offset, true); }
  function readU32(view, offset) { return view.getUint32(offset, true); }
  function safeZipPath(value) {
    const normalized = String(value || "").replace(/^\.\//, "");
    const segments = normalized.replace(/\/$/, "").split("/");
    if (segments.some(segment => !segment || segment === "." || segment === ".."
      || /[\\:\u0000-\u001f]/.test(segment) || /[ .]$/.test(segment))) {
      throw new Error("ZIP内に安全でないパスがあります");
    }
    return normalized;
  }

  const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  function crc32(data) {
    let crc = -1;
    for (const byte of data) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    return (crc ^ -1) >>> 0;
  }

  function parseStoredZipEntries(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (bytes.length > MAX_IMPORT_ZIP_BYTES) throw new Error("ZIPは100MB以下にしてください");
    if (bytes.length < 22) throw new Error("ZIPの終端がないか、途中で切れています");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let end = bytes.length - 22;
    const lowestEnd = Math.max(0, end - 65535);
    while (end >= lowestEnd && (readU32(view, end) !== 0x06054b50 || end + 22 + readU16(view, end + 20) !== bytes.length)) end--;
    if (end < lowestEnd) throw new Error("ZIPの終端がないか、途中で切れています");
    const count = readU16(view, end + 10);
    const central = readU32(view, end + 16);
    if (readU32(view, end + 4) || readU16(view, end + 8) !== count || count === 0xffff
        || central + readU32(view, end + 12) !== end) throw new Error("分割ZIP・ZIP64、または不正な中央ディレクトリには対応していません");
    const spans = [];
    const paths = new Map();
    let total = 0;
    let offset = central;
    for (let i = 0; i < count; i++) {
      if (offset + 46 > end || readU32(view, offset) !== 0x02014b50) throw new Error("ZIP中央ディレクトリが壊れています");
      const flags = readU16(view, offset + 8);
      const method = readU16(view, offset + 10);
      const crc = readU32(view, offset + 16);
      const compressed = readU32(view, offset + 20);
      const size = readU32(view, offset + 24);
      const length = readU16(view, offset + 28);
      const nameStart = offset + 46;
      const next = nameStart + length + readU16(view, offset + 30) + readU16(view, offset + 32);
      const local = readU32(view, offset + 42);
      if (next > end || readU16(view, offset + 34)) throw new Error("ZIP中央ディレクトリの範囲が不正です");
      if (flags & ~0x0800) throw new Error("暗号化・データ記述子等のフラグ付きZIPには対応していません");
      if (method || compressed !== size) throw new Error("Memo-Nexusが出力した無圧縮ZIPを選択してください");
      total += size;
      if (total > MAX_IMPORT_ZIP_BYTES) throw new Error("ZIPの展開容量が100MBを超えています");
      if (local + 30 > central || readU32(view, local) !== 0x04034b50
          || readU16(view, local + 4) !== readU16(view, offset + 6)
          || readU16(view, local + 6) !== flags || readU16(view, local + 8) !== method
          || readU32(view, local + 10) !== readU32(view, offset + 12)
          || readU32(view, local + 14) !== crc || readU32(view, local + 18) !== compressed
          || readU32(view, local + 22) !== size || readU16(view, local + 26) !== length) {
        throw new Error("ZIPのローカルヘッダと中央ディレクトリが一致しません");
      }
      const start = local + 30 + length + readU16(view, local + 28);
      const stop = start + size;
      const nameBytes = bytes.subarray(nameStart, nameStart + length);
      if (stop > central || nameBytes.some((byte, index) => byte !== bytes[local + 30 + index])) throw new Error("ZIPの名前またはサイズが一致しません");
      const name = safeZipPath(decoder.decode(nameBytes));
      const dir = name.endsWith("/");
      const canonical = name.replace(/\/$/, "").normalize("NFC").toLowerCase();
      if (paths.has(canonical) || (dir && size)) throw new Error("ZIP内に衝突するパスまたは不正なフォルダーがあります");
      paths.set(canonical, dir);
      spans.push({ local, start, stop, name, dir, crc });
      offset = next;
    }
    if (offset !== end) throw new Error("ZIP中央ディレクトリの件数が一致しません");
    let covered = 0;
    for (const span of spans.slice().sort((a, b) => a.local - b.local)) {
      if (span.local !== covered) throw new Error("ZIP内に未登録または重複したデータ範囲があります");
      covered = span.stop;
    }
    if (covered !== central) throw new Error("ZIPのデータ範囲が一致しません");
    for (const path of paths.keys()) {
      const parts = path.split("/");
      parts.pop();
      while (parts.length) {
        if (paths.get(parts.join("/")) === false) throw new Error("ZIP内のファイルとフォルダーのパスが衝突します");
        parts.pop();
      }
    }
    const entries = [];
    for (const { start, stop, name, dir, crc } of spans) {
      const data = bytes.subarray(start, stop);
      if (crc32(data) !== crc) throw new Error("ZIPのCRCが一致しません");
      if (!dir) entries.push({ name, data });
    }
    if (!entries.length) throw new Error("ZIP内にファイルがありません");
    return entries;
  }

  function imageMimeType(fileName) {
    const extension = String(fileName || "").toLowerCase().match(/\.([^.]+)$/)?.[1] || "";
    return IMAGE_MIME_BY_EXTENSION.get(extension) || "";
  }

  function buildMarkdownBundleImport(entries, idFactory = () => `import-${Math.random().toString(36).slice(2)}`) {
    const files = new Map((Array.isArray(entries) ? entries : []).map((entry) => [safeZipPath(entry.name), entry]));
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const notes = [];
    for (const [markdownPath, markdownEntry] of files) {
      if (!/\.md$/i.test(markdownPath)) continue;
      const directory = markdownPath.includes("/") ? markdownPath.slice(0, markdownPath.lastIndexOf("/")) : "";
      const attachments = [];
      const idsByPath = new Map();
      const source = decoder.decode(markdownEntry.data);
      const body = source.replace(/!\[((?:\\.|[^\]\\\n])*)\]\(<attachments\/([^>\r\n]+)>\)/g, (match, alt, relativeName) => {
        const attachmentPath = [directory, "attachments", relativeName].filter(Boolean).join("/");
        const entry = files.get(attachmentPath);
        const mimeType = imageMimeType(relativeName);
        if (!mimeType) return match;
        if (!entry) throw new Error("Markdown ZIPに必要な画像の添付本体がありません");
        let id = idsByPath.get(attachmentPath);
        if (!id) {
          id = idFactory();
          idsByPath.set(attachmentPath, id);
          attachments.push({ id, fileName: relativeName, mimeType, data: entry.data });
        }
        return `![${alt}](attachment://${id})`;
      });
      const fileName = markdownPath.split("/").pop() || "Webクリップ.md";
      notes.push({ title: fileName.replace(/\.md$/i, "") || "Webクリップ", body, attachments });
    }
    if (!notes.length) throw new Error("ZIP内にMarkdownファイルがありません");
    return notes;
  }

  const api = { MAX_IMPORT_ZIP_BYTES, buildMarkdownBundleImport, crc32, imageMimeType, parseStoredZipEntries };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusMarkdownBundleUtils = api;
})(typeof window !== "undefined" ? window : globalThis);
