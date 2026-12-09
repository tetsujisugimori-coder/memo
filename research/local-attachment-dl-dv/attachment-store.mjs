// Isolated experiment. Never imports the product DB or opens it by name.
const STORE = "records";
const VERSION = "arraybuffer-v1";

function metadata(r) {
  if (!r || typeof r.id !== "string" || !r.id || typeof r.memoId !== "string" || !r.memoId ||
      typeof r.fileName !== "string" || !r.fileName || typeof r.mimeType !== "string" ||
      !Number.isSafeInteger(r.size) || r.size < 0) throw new TypeError("invalid attachment metadata");
  const {id, memoId, fileName, mimeType, size} = r;
  return {id, memoId, fileName, mimeType, size};
}

export async function encodeAttachment(info, data) {
  const m = metadata(info);
  let buffer;
  if (data instanceof Blob) buffer = await data.arrayBuffer();
  else if (data instanceof ArrayBuffer) buffer = data.slice(0);
  else if (data instanceof Uint8Array) buffer = new Uint8Array(data).buffer;
  else throw new TypeError("unsupported input");
  if (buffer.byteLength !== m.size) throw new TypeError("attachment length mismatch");
  return {...m, storageFormat: VERSION, buffer};
}

export function decodeAttachment(record, ownerId, attachmentId) {
  const m = metadata(record);
  if (ownerId !== m.memoId || attachmentId !== m.id) throw new TypeError("attachment ownership mismatch");
  let blob;
  if (!Object.hasOwn(record, "storageFormat") && record.blob instanceof Blob && !Object.hasOwn(record, "buffer")) {
    blob = record.blob;
  } else if (record.storageFormat === VERSION && record.buffer instanceof ArrayBuffer && !Object.hasOwn(record, "blob")) {
    blob = new Blob([record.buffer], {type:m.mimeType});
  } else throw new TypeError("unknown or ambiguous attachment format");
  if (blob.size !== m.size) throw new TypeError("attachment length mismatch");
  return {...m, blob};
}

function connection(name) {
  if (!/^memo-dl-dv-[a-z0-9-]+$/.test(name)) throw new TypeError("synthetic database namespace required");
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  });
}

function complete(tx) {
  return new Promise((resolve,reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("transaction aborted"));
  });
}

export async function writeAtomic(name, memo, info, data) {
  if (!memo || typeof memo.id !== "string" || !memo.id || typeof memo.body !== "string") throw new TypeError("invalid memo");
  // Capture caller state before the first await. Materialize bytes before opening a DB transaction.
  const {id, body} = memo;
  if (info.memoId !== id) throw new TypeError("attachment ownership mismatch");
  const record = await encodeAttachment(info, data);
  const db = await connection(name);
  try {
    const tx = db.transaction(STORE, "readwrite");
    const done = complete(tx);
    try {
      const records = tx.objectStore(STORE);
      records.put({id,body}, ["memo",id]);
      // This sandbox only creates new attachments; duplicate keys must abort the memo write too.
      records.add(record, ["attachment",record.id]);
    } catch (e) {
      tx.abort();
      await done.catch(() => {});
      throw e;
    }
    await done;
  } finally {
    db.close();
  }
}

export async function readFromNewConnection(name, ownerId, attachmentId) {
  const db = await connection(name);
  try {
    const tx = db.transaction(STORE, "readonly");
    const done = complete(tx);
    const store = tx.objectStore(STORE);
    const memo = store.get(["memo",ownerId]), attachment = store.get(["attachment",attachmentId]);
    await done;
    if (!memo.result || !attachment.result) throw new Error("missing memo or attachment");
    return {memo:memo.result, attachment:decodeAttachment(attachment.result, ownerId, attachmentId)};
  } finally {
    db.close();
  }
}
