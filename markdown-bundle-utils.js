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
    const normalized = String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
    const parts = normalized.replace(/\/$/, "").split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[:\x00-\x1f\x7f]/.test(part))) {
      throw new Error("ZIP内に安全でないパスがあります");
    }
    return normalized;
  }

  const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  });

  function crc32(data) {
    let crc = -1;
    for (const byte of data) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    return (crc ^ -1) >>> 0;
  }

  function endOfCentralDirectory(view) {
    for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 22 - 0xffff); offset -= 1) {
      if (readU32(view, offset) === 0x06054b50 && offset + 22 + readU16(view, offset + 20) === view.byteLength) return offset;
    }
    throw new Error("ZIPの中央ディレクトリが見つかりません");
  }

  function parseStoredZipEntries(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (!bytes.length || bytes.length > MAX_IMPORT_ZIP_BYTES) throw new Error("ZIPは100MB以下にしてください");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const end = endOfCentralDirectory(view);
    const count = readU16(view, end + 10);
    const centralStart = readU32(view, end + 16);
    if (readU16(view, end + 4) || readU16(view, end + 6) || readU16(view, end + 8) !== count
        || count === 0xffff || centralStart + readU32(view, end + 12) !== end) {
      throw new Error("ZIPの中央ディレクトリが不正です");
    }
    const entries = [];
    const names = new Set();
    const ranges = [];
    let offset = centralStart;
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > end || readU32(view, offset) !== 0x02014b50) throw new Error("ZIPの中央ディレクトリが不正です");
      const flags = readU16(view, offset + 8);
      const method = readU16(view, offset + 10);
      const checksum = readU32(view, offset + 16);
      const size = readU32(view, offset + 20);
      const nameLength = readU16(view, offset + 28);
      const next = offset + 46 + nameLength + readU16(view, offset + 30) + readU16(view, offset + 32);
      const local = readU32(view, offset + 42);
      if (flags & ~0x0800 || method !== 0 || size !== readU32(view, offset + 24) || readU16(view, offset + 34)) {
        throw new Error("Memo-Nexusが出力した無圧縮ZIPを選択してください");
      }
      if (next > end || local + 30 > centralStart || readU32(view, local) !== 0x04034b50
          || readU16(view, local + 6) !== flags || readU16(view, local + 8) !== method
          || readU32(view, local + 14) !== checksum || readU32(view, local + 18) !== size
          || readU32(view, local + 22) !== size || readU16(view, local + 26) !== nameLength) {
        throw new Error("ZIPのローカルヘッダーと中央ディレクトリが一致しません");
      }
      const nameStart = local + 30;
      const dataStart = nameStart + nameLength + readU16(view, local + 28);
      const dataEnd = dataStart + size;
      const centralName = bytes.subarray(offset + 46, offset + 46 + nameLength);
      if (dataEnd > centralStart || centralName.some((byte, position) => byte !== bytes[nameStart + position])) {
        throw new Error("ZIPの範囲またはファイル名が一致しません");
      }
      const name = safeZipPath(decoder.decode(centralName));
      const key = name.replace(/\/$/, "").normalize("NFC");
      if (names.has(key)) throw new Error("ZIP内に同じパスが複数あります");
      names.add(key);
      ranges.push({ start: local, end: dataEnd });
      if (!name.endsWith("/")) entries.push({ name, dataStart, dataEnd, checksum });
      else if (size || checksum) throw new Error("ZIPのディレクトリエントリーが不正です");
      offset = next;
    }

    let expectedStart = 0;
    for (const range of ranges.sort((a, b) => a.start - b.start)) {
      if (range.start !== expectedStart) throw new Error("ZIPのローカルエントリーの範囲が不正です");
      expectedStart = range.end;
    }
    if (offset !== end || expectedStart !== centralStart) throw new Error("ZIPのエントリー数または長さが一致しません");
    if (!entries.length) throw new Error("ZIP内にファイルがありません");
    return entries.map(({ name, dataStart, dataEnd, checksum }) => {
      const data = bytes.subarray(dataStart, dataEnd);
      if (crc32(data) !== checksum) throw new Error("ZIPのCRCが一致しません");
      return { name, data };
    });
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
        if (!entry || !mimeType) return match;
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
