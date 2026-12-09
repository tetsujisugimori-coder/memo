(function initializeAttachmentStorage(root) {
  "use strict";
  // This string is a qualification origin, not an authentication mechanism.
  const ORIGIN = "http://127.0.0.1:18737";
  const LEGACY = "memo-nexus";
  const PREVIEW = "memo-nexus-local-preview-dw-v1";
  const FORMAT = "arraybuffer-v1";
  const enabled = (origin = root.location?.origin) => origin === ORIGIN;
  const databaseName = (origin) => enabled(origin) ? PREVIEW : LEGACY;

  function validate(record) {
    if (!record || typeof record.id !== "string" || !record.id ||
        typeof record.memoId !== "string" || !record.memoId ||
        typeof record.fileName !== "string" || !record.fileName ||
        typeof record.mimeType !== "string" ||
        (record.size != null && (!Number.isSafeInteger(record.size) || record.size < 0))) {
      throw new TypeError("不正な添付メタデータです");
    }
  }
  function asBlob(record) {
    if (!record || (!Object.hasOwn(record, "storageFormat") && !Object.hasOwn(record, "buffer"))) return record;
    validate(record);
    if (record.storageFormat !== FORMAT || !(record.buffer instanceof ArrayBuffer) ||
        Object.hasOwn(record, "blob") || record.size !== record.buffer.byteLength) {
      throw new TypeError("不明または不完全な添付保存形式です");
    }
    const { storageFormat, buffer, ...metadata } = record;
    return { ...metadata, blob: new Blob([buffer], { type: metadata.mimeType }) };
  }
  async function encode(record, origin) {
    if (!enabled(origin)) return record;
    validate(record);
    if (Object.hasOwn(record, "storageFormat") || Object.hasOwn(record, "buffer") || !(record.blob instanceof Blob)) {
      throw new TypeError("保存元の添付形式が不正です");
    }
    const { blob, ...metadata } = record;
    if (metadata.size != null && metadata.size !== blob.size) throw new TypeError("添付サイズが一致しません");
    const buffer = await blob.arrayBuffer();
    if (buffer.byteLength !== blob.size) throw new TypeError("添付バイトが不足しています");
    return { ...metadata, size: blob.size, mimeType: metadata.mimeType || blob.type, storageFormat: FORMAT, buffer };
  }
  const api = Object.freeze({ ORIGIN, PREVIEW, FORMAT, enabled, databaseName, asBlob, encode });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MemoNexusAttachmentStoragePreview = api;
})(globalThis);
