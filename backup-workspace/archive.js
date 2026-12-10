// Version 1 is an ordered, length-delimited bundle. Binary payloads never pass through JSON.
export const stores = [
  "notes",
  "collections",
  "tags",
  "attachments",
  "note-tombstones",
  "note-conflicts",
];
export const limit = 64 * 1024 * 1024;
export const receiptLimit = 4 * 1024 * 1024;
const maxRows = 20000;
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
const magic = encoder.encode("MNBACK01");
const fail = (message) => {
  throw new Error(message);
};
const keyOf = (name, row) => (name === "note-tombstones" ? row.noteId : row.id);
export function emptyState() {
  return Object.fromEntries([
    ...stores.map((name) => [name, []]),
    ["drafts", []],
    ["theme", null],
  ]);
}
export async function sha(data) {
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
const restricted =
  /(?:password|passwd|api.?key|access.?key|authorization|cookie|credential|token|secret|directory.?handle|file.?handle|private.?key|^__proto__$|^constructor$|^prototype$)/i;
export function safeData(value, depth = 0) {
  if (depth > 80) fail("メタデータの階層が上限を超えました");
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    Number.isFinite(value)
  )
    return value;
  if (Array.isArray(value)) return value.map((x) => safeData(x, depth + 1));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype)
    fail("収録できないメタデータ型があります");
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const field = value[key];
    if (restricted.test(key))
      fail("権限または秘密情報を含み得るフィールドがあり、収録を停止しました");
    if (field === undefined) fail("未定義のメタデータを収録できません");
    if (
      typeof field === "string" &&
      /url|href/i.test(key) &&
      /https?:\/\/[^/\s]*@|[?&](?:token|key|access_token|api_key|signature|password)=/i.test(
        field,
      )
    )
      fail("認証情報を含み得るURLがあります");
    out[key] = safeData(field, depth + 1);
  }
  return out;
}
const jsonBytes = (obj) => encoder.encode(JSON.stringify(safeData(obj)));
export const same = (a, b) =>
  JSON.stringify(safeData(a)) === JSON.stringify(safeData(b));
export function draftAssetsAvailable(state) {
  const assets = new Map(state.attachments.map((row) => [row.id, row.memoId]));
  const matches = (id, text) =>
    [
      ...globalThis.MemoNexusAttachmentUtils.extractAttachmentReferenceIds(
        text || "",
      ),
    ].every((key) => assets.get(key) === id);
  return (
    state.drafts.every(
      (d) => matches(d.id, d.body) && matches(d.id, d.conflictBase?.body),
    ) &&
    state["note-conflicts"].every((row) =>
      [
        row.body,
        row.baseBody,
        row.committedBody,
        row.attemptedBody,
        row.snapshot?.body,
        row.committedSnapshot?.body,
      ].every((body) => matches(row.noteId, body)),
    )
  );
}
const idOk = (id) =>
  typeof id === "string" && id.length > 0 && id.length <= 1024;
const validTime = (v) =>
  (typeof v === "number" && Number.isFinite(new Date(v).getTime())) ||
  (typeof v === "string" && Number.isFinite(Date.parse(v)));
function noteShape(row) {
  if (
    !idOk(row?.id) ||
    typeof row.title !== "string" ||
    typeof row.body !== "string" ||
    !validTime(row.createdAt) ||
    !validTime(row.updatedAt) ||
    (row.revision !== undefined &&
      (!Number.isSafeInteger(row.revision) || row.revision < 0))
  )
    fail("メモのID・日時・revision・本文が不正です");
}
export function validate(state) {
  let count = 0;
  const maps = {};
  for (const name of stores) {
    if (!Array.isArray(state[name])) fail("必須ストアがありません");
    count += state[name].length;
    const map = new Map();
    for (const row of state[name]) {
      const key = keyOf(name, row);
      if (!idOk(key) || map.has(key)) fail("IDが欠落または重複しています");
      map.set(key, row);
    }
    maps[name] = map;
  }
  if (count > maxRows) fail("収録件数が上限を超えました");
  globalThis.MemoNexusBackupBundleUtils.validateMemberships(
    state.notes,
    state.collections,
    state.tags,
  );
  for (const note of state.notes) {
    noteShape(note);
    if (
      !maps.collections.has(note.collectionId) ||
      !Array.isArray(note.tags) ||
      (note.deletedAt != null && !validTime(note.deletedAt))
    )
      fail("メモの所属・タグ・ゴミ箱状態が不正です");
    if (maps["note-tombstones"].has(note.id))
      fail("メモと完全削除履歴が矛盾しています");
    for (const id of globalThis.MemoNexusAttachmentUtils.extractAttachmentReferenceIds(
      note.body,
    ))
      if (maps.attachments.get(id)?.memoId !== note.id)
        fail("本文の添付参照が不正です");
  }
  for (const row of state.attachments) {
    if (
      !maps.notes.has(row.memoId) ||
      typeof row.fileName !== "string" ||
      typeof row.mimeType !== "string" ||
      !(row.blob instanceof Blob) ||
      (row.size != null && row.size !== row.blob.size) ||
      Object.hasOwn(row, "bytes") ||
      Object.hasOwn(row, "contentType")
    )
      fail("添付本体・サイズ・所有メモが不正です");
  }
  for (const row of state["note-tombstones"])
    if (
      !idOk(row.deletionId) ||
      !validTime(row.deletedAt) ||
      row.schemaVersion !== 1
    )
      fail("完全削除履歴が不正です");
  const conflicts = maps["note-conflicts"];
  for (const row of conflicts.values()) {
    const request = row.requestId;
    if (
      !idOk(request) ||
      !idOk(row.noteId) ||
      !["draft:" + request, "rejection:" + request].includes(row.id) ||
      !globalThis.MemoNexusNoteConflictStore.validRecovery(
        {
          draft: conflicts.get("draft:" + request),
          receipt: conflicts.get("rejection:" + request),
        },
        request,
      )
    )
      fail("競合原稿・拒否記録の対が不正です");
  }
  if (
    ![null, "light", "dark"].includes(state.theme) ||
    !Array.isArray(state.drafts) ||
    state.drafts.length > maxRows ||
    state.drafts.some(
      (d) =>
        !idOk(d?.id) ||
        typeof d.body !== "string" ||
        typeof d.title !== "string",
    )
  )
    fail("テーマまたは退避原稿が不正です");
}

export async function encode(state, coverage, generation) {
  validate(state);
  coverage = {
    ...coverage,
    draftAssetsComplete:
      coverage.draftAssetsComplete !== false && draftAssetsAvailable(state),
  };
  coverageOf(coverage);
  if (!idOk(generation)) fail("保存世代がありません");
  const parts = [],
    inventory = [],
    counts = {};
  let total = 0;
  async function append(name, bytes) {
    const size = bytes instanceof Blob ? bytes.size : bytes.byteLength;
    total += size;
    if (total > limit) fail("バックアップは64 MiBまでです");
    inventory.push({ name, size, sha256: await sha(bytes) });
    parts.push(bytes);
  }
  for (const name of stores) {
    const rows = [...state[name]].sort((a, b) =>
      keyOf(name, a) < keyOf(name, b) ? -1 : 1,
    );
    counts[name] = rows.length;
    if (name !== "attachments") {
      await append(name + ".json", jsonBytes(rows));
      continue;
    }
    const metadata = [];
    for (const [i, row] of rows.entries()) {
      const { blob, ...fields } = row;
      metadata.push({ fields, type: blob.type });
      await append("assets/" + i, blob);
    }
    await append("attachments.json", jsonBytes(metadata));
  }
  await append("drafts.json", jsonBytes(state.drafts));
  counts.drafts = state.drafts.length;
  await append("settings.json", jsonBytes({ theme: state.theme }));
  const header = jsonBytes({
    format: "memo-nexus-state",
    version: 1,
    appVersion: "0.5.0",
    schema: 8,
    generation,
    coverage,
    counts,
    inventory,
  });
  if (header.length > 4 * 1024 * 1024 || total + header.length + 76 > limit)
    fail("目録または全体サイズが上限を超えました");
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, header.length, true);
  return new Blob(
    [magic, size, encoder.encode(await sha(header)), header, ...parts],
    { type: "application/octet-stream" },
  );
}
export function coverageOf(conditions) {
  const keys = [
    "stores",
    "soleClient",
    "draftsStable",
    "settingsStable",
    "externalSettled",
    "ownerQuiescent",
    "draftAssetsComplete",
  ];
  if (
    !conditions ||
    Object.keys(conditions).length !== keys.length ||
    keys.some((k) => typeof conditions[k] !== "boolean")
  )
    fail("取得状態の契約が不正です");
  return keys.every((k) => conditions[k]) ? "complete" : "partial";
}
export async function decode(file) {
  if (!(file instanceof Blob) || file.size < 76 || file.size > limit)
    fail("バックアップサイズが不正です");
  const prefix = new Uint8Array(await file.slice(0, 76).arrayBuffer());
  if (!magic.every((b, i) => prefix[i] === b))
    fail("完全バックアップの形式が違います");
  const n = new DataView(prefix.buffer).getUint32(8, true);
  if (n > 4 * 1024 * 1024 || 76 + n > file.size) fail("目録長が不正です");
  const header = await file.slice(76, 76 + n).arrayBuffer();
  if ((await sha(header)) !== decoder.decode(prefix.slice(12)))
    fail("目録のSHA-256が一致しません");
  const manifest = safeData(JSON.parse(decoder.decode(header)));
  if (
    manifest.format !== "memo-nexus-state" ||
    manifest.version !== 1 ||
    manifest.schema !== 8 ||
    manifest.appVersion !== "0.5.0" ||
    !idOk(manifest.generation) ||
    !Array.isArray(manifest.inventory) ||
    manifest.inventory.length > maxRows + 8
  )
    fail("未対応のバックアップ契約です");
  const kind = coverageOf(manifest.coverage);
  let pos = 76 + n;
  const files = new Map();
  for (const entry of manifest.inventory) {
    if (
      typeof entry.name !== "string" ||
      files.has(entry.name) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      pos + entry.size > file.size
    )
      fail("収録目録が不正です");
    const bytes = file.slice(pos, pos + entry.size);
    pos += entry.size;
    if ((await sha(bytes)) !== entry.sha256)
      fail("収録ファイルのSHA-256が一致しません");
    files.set(entry.name, bytes);
  }
  if (pos !== file.size) fail("目録外のデータがあります");
  const take = (name) => {
    const f = files.get(name);
    if (!f) fail("必須ファイルがありません");
    files.delete(name);
    return f;
  };
  const read = async (name) =>
    safeData(JSON.parse(decoder.decode(await take(name).arrayBuffer())));
  const state = emptyState();
  for (const name of stores) {
    const rows = await read(name + ".json");
    if (!Array.isArray(rows) || rows.length !== manifest.counts[name])
      fail("収録件数と目録が一致しません");
    state[name] =
      name === "attachments"
        ? rows.map(({ fields, type }, i) => ({
            ...fields,
            blob: new Blob([take("assets/" + i)], { type }),
          }))
        : rows;
  }
  state.drafts = await read("drafts.json");
  const settings = await read("settings.json");
  if (
    Object.keys(settings).join() !== "theme" ||
    state.drafts.length !== manifest.counts.drafts ||
    files.size
  )
    fail("設定・原稿件数・目録の範囲が不正です");
  state.theme = settings.theme;
  validate(state);
  if (manifest.coverage.draftAssetsComplete && !draftAssetsAvailable(state))
    fail("原稿が参照する添付本体を確認できません");
  return { state, manifest, kind };
}
