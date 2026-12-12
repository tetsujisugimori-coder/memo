import "../attachment-storage-preview.js";
import {
  stores,
  emptyState,
  limit,
  safeData,
  same,
  validate,
  coverageOf,
  encode,
  decode,
  sha,
} from "./archive.js";
import { inspectRecoveryInputs } from "./recovery-check.js";

const attachmentCodec = globalThis.MemoNexusAttachmentStoragePreview;
const sourceDB = attachmentCodec?.databaseName() ?? "memo-nexus";
const archiveDB = globalThis.MemoNexusDailyTrial?.isolationName ?? "memo-nexus-isolated-restore-v1";
const restorePlans = new WeakMap();
const captured = {
  stores: true,
  soleClient: true,
  draftsStable: true,
  settingsStable: true,
  externalSettled: true,
  ownerQuiescent: true,
  draftAssetsComplete: true,
};
function finished(tx) {
  return new Promise((ok, no) => {
    tx.oncomplete = ok;
    tx.onabort = () =>
      no(tx.error || new Error("トランザクションを中止しました"));
  });
}
function result(request) {
  return new Promise((ok, no) => {
    request.onsuccess = () => ok(request.result);
    request.onerror = () => no(request.error);
  });
}
async function openExisting(name) {
  const request = indexedDB.open(name);
  request.onupgradeneeded = () => request.transaction.abort(); // Never create or migrate the normal DB.
  const db = await result(request);
  if (
    db.version !== 8 ||
    ![...stores, "local-config"].every((n) =>
      db.objectStoreNames.contains(n),
    ) ||
    db.objectStoreNames.length !== stores.length + 1
  ) {
    db.close();
    throw new Error("このDBの保存範囲・形式を確認できません");
  }
  db.onversionchange = () => db.close();
  return db;
}
export async function openWorkspace() {
  const request = indexedDB.open(archiveDB, 1);
  request.onupgradeneeded = () => {
    for (const name of ["generations", "checkpoints", "control"])
      request.result.createObjectStore(name);
  };
  const db = await result(request);
  db.onversionchange = () => db.close();
  return db;
}
async function get(db, name, key) {
  const tx = db.transaction(name, "readonly"),
    done = finished(tx);
  const req = tx.objectStore(name).get(key);
  await done;
  return req.result;
}
async function add(db, name, key, value) {
  const tx = db.transaction(name, "readwrite"),
    done = finished(tx);
  tx.objectStore(name).add(value, key);
  await done;
}
function readSide(key) {
  try {
    return { ok: true, value: localStorage.getItem(key) };
  } catch {
    return { ok: false, value: null };
  }
}
const transferPrefix = "profile-transfer-v1/";
const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function readTrialContext() {
  const trial = globalThis.MemoNexusDailyTrial;
  const route = globalThis.location;
  const dedicated = route?.protocol === "http:" && route.hostname === "127.0.0.1" &&
    route.pathname.startsWith("/__memo_daily_trial__/");
  if (dedicated && (!trial?.enabled || trial.referenceVersion !== 1))
    throw new Error("試験DBの照合機能の版が一致しません。");
  return trial;
}

export async function readSource(ownerQuiescent, soleClient, transferRequest = null) {
  if (transferRequest !== null && !requestId.test(transferRequest))
    throw new Error("移行先が発行した今回の受付番号を入力してください");
  return globalThis.MemoNexusSnapshotLock.capture((lock) =>
    captureSource(ownerQuiescent, soleClient, lock, transferRequest),
  );
}
async function captureSource(ownerQuiescent, soleClient, lock, transferRequest) {
  const trial = readTrialContext();
  const workingBank = trial ? trial.workingName((await trial.requireReference()).pointer) : sourceDB;
  const draftKey = trial?.draftKey(workingBank) ?? "memo-nexus-current-draft";
  const first = await soleClient(),
    draft = readSide(draftKey),
    theme = readSide("memo-nexus-theme");
  const db = await openExisting(workingBank),
    state = emptyState();
  let externalSettled = false;
  try {
    const tx = db.transaction([...stores, "local-config"], "readonly"),
      done = finished(tx);
    const config = tx.objectStore("local-config"),
      intent = config.count("writeIntent"),
      status = config.get("state");
    const history = globalThis.MemoNexusNoteTombstone;
    const ledger = transferRequest && config.get(history.RESTORE_HISTORY_KEY);
    const retained = trial && config.get(trial.recoveryMetadataKey);
    let generationsSettled = true;
    const tracker = config.openCursor(
      IDBKeyRange.bound("portableGeneration:", "portableGeneration:\uffff"),
    );
    tracker.onsuccess = () => {
      const cursor = tracker.result;
      if (!cursor) return;
      if (cursor.value?.value?.phase !== "committed")
        generationsSettled = false;
      cursor.continue();
    };
    let count = 0,
      size = 0,
      error;
    for (const name of stores) {
      const scan = tx.objectStore(name).openCursor();
      scan.onsuccess = () => {
        try {
          const cursor = scan.result;
          if (!cursor) return;
          const row = name === "attachments" ? (attachmentCodec?.asBlob(cursor.value) ?? cursor.value) : cursor.value;
          if (name === "attachments") {
            if (!(row.blob instanceof Blob))
              throw new Error("未対応の添付本体です");
            const { blob, ...meta } = row;
            size += blob.size + JSON.stringify(meta).length * 2;
          } else size += JSON.stringify(row).length * 2;
          if (++count > 20000 || size > limit)
            throw new Error("件数または64 MiBの取得上限に達しました");
          state[name].push(row);
          cursor.continue();
        } catch (err) {
          error = err;
          tx.abort();
        }
      };
    }
    try {
      await done;
    } catch (err) {
      throw error || err;
    }
    const current = status.result?.value;
    if (trial && workingBank !== trial.initialName && !retained?.result)
      throw new Error("試験DBの復旧原稿・テーマの保管記録がなく、完全バックアップを作成できません");
    if (retained?.result) {
      const checked = safeData(retained.result.value);
      if (!Array.isArray(checked?.drafts) || ![null, "light", "dark"].includes(checked.theme))
        throw new Error("試験DBに保持した復旧原稿とテーマを確認できません");
      state.drafts = checked.drafts;
      state.theme = checked.theme;
    }
    if (ledger) {
      const witness = ledger.result?.value;
      const actual = history.deletionEvidence(state["note-tombstones"]);
      if (!requestId.test(witness?.epoch) || actual === null ||
          actual !== history.deletionEvidence(witness.tombstones))
        throw new Error("移行元の削除履歴と照合記録が一致することを確認できません");
    }
    externalSettled =
      !intent.result &&
      generationsSettled &&
      (!status.result ||
        (["unconfigured", "saved", "unsupported"].includes(current?.status) &&
          !current.pendingChanges));
  } finally {
    db.close();
  }
  const endDraft = readSide(draftKey),
    endTheme = readSide("memo-nexus-theme");
  let draftOK = draft.ok && endDraft.ok && draft.value === endDraft.value;
  if (draft.value !== null) {
    try {
      const row = safeData(JSON.parse(draft.value));
      if (
        !row?.id ||
        typeof row.body !== "string" ||
        typeof row.title !== "string"
      )
        throw Error();
      if (!state.drafts.some((candidate) => same(candidate, row))) state.drafts.push(row);
    } catch {
      draftOK = false;
    }
  }
  const themeOK =
    theme.ok &&
    endTheme.ok &&
    theme.value === endTheme.value &&
    [null, "light", "dark"].includes(theme.value);
  if (themeOK && theme.value !== null) state.theme = theme.value;
  const coverage = {
    stores: true,
    soleClient: (await soleClient()) && first && lock,
    draftsStable: draftOK,
    settingsStable: themeOK,
    externalSettled,
    ownerQuiescent,
  };
  const generation = (transferRequest ? transferPrefix + transferRequest + "/" : "") + crypto.randomUUID(),
    file = await encode(state, coverage, generation);
  const check = await decode(file);
  if (transferRequest && check.kind !== "complete")
    throw new Error("移行には静止を確認した完全バックアップが必要です");
  return { file, kind: check.kind, manifest: check.manifest };
}

export function isTransfer(manifest) {
  return manifest.generation.startsWith(transferPrefix);
}

export async function requireFreshProfile() {
  const trial = readTrialContext();
  const reference = await trial?.requireReference();
  const bank = reference?.pointer.pendingTransfer ? trial.initialName :
    reference ? trial.workingName(reference.pointer) : sourceDB;
  if (!indexedDB.databases || (reference?.databases ?? await indexedDB.databases()).some(row => row.name === bank))
    throw new Error("通常メモDBのない新規プロファイルで、このページを直接開いてください");
}

export async function requestEditorTransfer(db) {
  const trial = readTrialContext();
  if (!trial?.protectedOrigin) throw new Error("保護試験の移行先で受付を開始してください");
  await requireFreshProfile();
  // Serialize ticket issuance against startup and other destination requests.
  return globalThis.MemoNexusSnapshotLock.capture(async locked => {
    if (!locked) throw new Error("移行先の編集画面を閉じてください");
    await requireFreshProfile();
    const tx = db.transaction("control", "readwrite", { durability: "strict" });
    const done = finished(tx);
    const control = tx.objectStore("control");
    const active = control.get("active");
    const pending = control.get("pendingReadback");
    const existing = control.get(trial.editorTransferKey);
    let ticket;
    existing.onsuccess = () => {
      if (active.result || pending.result || (existing.result && existing.result.phase !== "requested")) {
        tx.abort();
        return;
      }
      ticket = existing.result?.ticket ?? crypto.randomUUID();
      if (!existing.result) control.add({ ticket, phase: "requested" }, trial.editorTransferKey);
    };
    await done;
    return ticket;
  });
}

function transferIdentity(incoming, request) {
  const [prefix, intended, capture, ...extra] = incoming.manifest.generation.split("/");
  if (incoming.kind !== "complete" || prefix + "/" !== transferPrefix ||
      intended !== request || !requestId.test(capture) || extra.length)
    throw new Error("今回の受付番号・完全取得・移行元の世代を照合できません");
  return incoming.manifest.generation;
}

export async function previewTransfer(db, file, request, digest) {
  await requireFreshProfile();
  if (!requestId.test(request) || !/^[0-9a-f]{64}$/.test(digest))
    throw new Error("今回の受付番号と移行元に表示されたSHA-256が必要です");
  const incoming = await decode(file);
  const sourceGeneration = transferIdentity(incoming, request);
  const bytes = await file.arrayBuffer();
  if (await sha(bytes) !== digest)
    throw new Error("今回の受付番号・完全取得・移行元のSHA-256を照合できません");
  const trial = readTrialContext();
  let protectedTransfer;
  if (trial?.protectedOrigin) {
    const ticket = await get(db, "control", trial.editorTransferKey);
    if (ticket?.phase !== "requested" || ticket.ticket !== request)
      throw new Error("発行済みの移行受付番号と一致しません");
    protectedTransfer = { ticket: request, sourceGeneration, archiveSha256: digest, bytes };
  }
  const plan = await makePlan(db, incoming, { transfer: true, protectedTransfer });
  if (plan.base.id !== null) throw new Error("移行先の隔離領域は既に使用されています");
  return plan;
}

export async function verifyEditorTransferSource(original, checkFile, checkDigest, transfer) {
  const check = await decode(checkFile);
  const generation = transferIdentity(check, transfer.recheckTicket);
  if (!/^[0-9a-f]{64}$/.test(checkDigest) || await sha(checkFile) !== checkDigest)
    throw new Error("移行元画面と再取得ファイルのSHA-256を照合できません");
  if (!same(original.manifest.inventory, check.manifest.inventory) ||
      !same(original.manifest.counts, check.manifest.counts)) {
    throw Object.assign(new Error("移行元の再取得が変わりました。旧領域を保持して移行を保留しました"), {
      code: "source-changed", sourceCheckGeneration: generation, sourceCheckSha256: checkDigest,
    });
  }
  return { sourceCheckGeneration: generation, sourceCheckSha256: checkDigest };
}
async function materialize(state) {
  const attachments = [];
  for (const { blob, ...meta } of state.attachments)
    attachments.push({
      ...meta,
      bytes: await blob.arrayBuffer(),
      contentType: blob.type,
    });
  return { ...state, attachments };
}
function hydrate(row) {
  return {
    ...row,
    attachments: row.attachments.map(({ bytes, contentType, ...meta }) => ({
      ...meta,
      blob: new Blob([bytes], { type: contentType }),
    })),
  };
}
export async function currentWorkspace(db) {
  const tx = db.transaction(["control", "generations"], "readonly"),
    done = finished(tx);
  const cursor = tx.objectStore("control").get("active");
  let record;
  cursor.onsuccess = () => {
    if (cursor.result)
      record = tx.objectStore("generations").get(cursor.result);
  };
  await done;
  if (!cursor.result)
    return { id: null, state: emptyState(), coverage: { ...captured } };
  if (!record?.result) throw new Error("隔離世代の実体がありません");
  const stored = record.result,
    state = hydrate(stored.data);
  await verifyGeneration(cursor.result, stored, state);
  return { id: cursor.result, state, coverage: stored.coverage };
}
async function verifyGeneration(id, record, state) {
  const bytes = await encode(state, record.coverage, id);
  if ((await sha(bytes)) !== record.digest)
    throw new Error("復元世代の読戻しが一致しません");
}
function unionRows(a, b, key, label) {
  const out = new Map(a.map((row) => [row[key], row]));
  for (const row of b) {
    const current = out.get(row[key]);
    if (current && !same(row, current))
      throw new Error(
        label + "の同一IDに異なる履歴があります。両方の原物を保持してください",
      );
    out.set(row[key], row);
  }
  return [...out.values()];
}
export async function mergeProtected(base, incoming) {
  const next = emptyState(),
    held = [];
  next["note-tombstones"] = unionRows(
    base["note-tombstones"],
    incoming["note-tombstones"],
    "noteId",
    "完全削除",
  );
  const tombstones = new Set(next["note-tombstones"].map((r) => r.noteId));
  next["note-conflicts"] = unionRows(
    base["note-conflicts"],
    incoming["note-conflicts"],
    "id",
    "競合原稿",
  );
  for (const field of ["collections", "tags"])
    next[field] = unionRows(base[field], incoming[field], "id", field);
  // Timestamps from unrelated devices are not proof of ancestry.
  next.notes = unionRows(
    base.notes.filter((n) => !tombstones.has(n.id)),
    incoming.notes.filter((n) => !tombstones.has(n.id)),
    "id",
    "メモ本文・revision",
  );
  for (const note of [...base.notes, ...incoming.notes].filter((n) =>
    tombstones.has(n.id),
  )) {
    if (
      !next.drafts.some((d) => same(d, note)) &&
      !held.some((d) => same(d, note))
    )
      held.push(note);
  }
  const assets = new Map();
  for (const row of [...base.attachments, ...incoming.attachments]) {
    const { blob, ...meta } = row;
    if (tombstones.has(row.memoId))
      throw new Error(
        "削除履歴と添付付き原稿が競合しています。元の添付を保持して停止しました",
      );
    if (assets.has(row.id)) {
      const { blob: existing, ...oldMeta } = assets.get(row.id);
      if (
        !same(oldMeta, meta) ||
        existing.type !== blob.type ||
        (await sha(existing)) !== (await sha(blob))
      )
        throw new Error("添付IDの内容が衝突しています");
    } else assets.set(row.id, row);
  }
  next.attachments = [...assets.values()];
  const seen = new Set();
  for (const draft of [...base.drafts, ...incoming.drafts, ...held]) {
    const key = JSON.stringify(safeData(draft));
    if (!seen.has(key)) {
      next.drafts.push(draft);
      seen.add(key);
    }
  }
  next.theme = incoming.theme ?? base.theme;
  validate(next);
  return next;
}
function combineCoverage(a, b) {
  return Object.fromEntries(
    Object.keys(captured).map((key) => [key, a[key] && b[key]]),
  );
}
export async function previewRescue(db, { row, sourceState, origin }) {
  if (!row || !sourceState || !origin)
    throw new Error("資料の一括復元はできません。救済する原稿を選んでください");
  row = structuredClone(row);
  origin = structuredClone(origin);
  const upstreamId = row.note.rescueOrigin?.originalNoteId ?? row.note.rescueOrigin?.noteId ?? row.note.id;
  const sourceIds = new Set([row.note.id, upstreamId]);
  if (origin.format === "isolated-draft") {
    const current = await currentWorkspace(db);
    if (!row.draft || origin.generation !== current.id)
      throw new Error("現在の隔離世代で退避原稿を確認できません");
    sourceState = current.state;
  } else if (sourceState["note-tombstones"].some(({ noteId }) => sourceIds.has(noteId))) {
    throw new Error("出典で完全削除済みの原稿は選べません");
  }
  if (!memberRescueRows(sourceState, row.draft).some((source) => same(source, row.note)))
    throw new Error("選んだ原稿と出典が一致しません");
  const now = Date.now(),
    state = emptyState(),
    id = crypto.randomUUID(),
    note = row.note;
  const groups = new Map(sourceState.collections.map(group => [group.id, group]));
  let collection = groups.get(note.collectionId);
  if (!collection && note.collectionId && note.collectionId !== "system-unclassified")
    throw new Error("原稿の所属先を確認できません");
  // Older ZIPs can omit the system collection. Give that selection its own
  // group rather than inventing metadata for the reserved system ID.
  collection ??= groups.get("system-unclassified") || {
    id: crypto.randomUUID(), name: "救済（所属なし）", parentId: null,
  };
  const seen = new Set();
  for (let group = collection; group; group = groups.get(group.parentId)) {
    if (seen.has(group.id) || (group.parentId && !groups.has(group.parentId))) throw new Error("所属先の階層を確認できません");
    seen.add(group.id);
    state.collections.push(group);
  }
  const tags = note.tags || [];
  state.tags = sourceState.tags.filter(tag => tags.includes(tag.id));
  const attachmentUtils = globalThis.MemoNexusAttachmentUtils,
    replacements = [];
  const owned = new Map(sourceState.attachments.filter(a => a.memoId === note.id).map(a => [a.id, a]));
  const wanted = new Set(attachmentUtils.extractAttachmentReferenceIds(note.body));
  if (!row.draft) for (const assetId of owned.keys()) wanted.add(assetId);
  for (const priorId of wanted) {
    const source = owned.get(priorId);
    if (!source)
      throw new Error("原稿の添付本体を確認できません。原稿を保持しました");
    const newId = crypto.randomUUID();
    replacements.push({ sourceId: priorId, id: newId });
    state.attachments.push({ ...source, id: newId, memoId: id });
  }
  if (tags.some((tag) => !state.tags.some((row) => row.id === tag)))
    throw new Error("原稿のタグ定義が不足しています");
  state.notes = [
    {
      id,
      title: note.title,
      body: attachmentUtils.remapImportedAttachmentReferences(
        note.body,
        replacements,
      ),
      revision: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      collectionId: collection.id,
      tags,
      rescueOrigin: { ...origin, noteId: note.id, originalNoteId: upstreamId },
    },
  ];
  const file = await encode(state, {
    stores: false, soleClient: false, draftsStable: false, settingsStable: false,
    externalSettled: false, ownerQuiescent: false,
  }, id);
  const incoming = await decode(file);
  const plan = await makePlan(db, incoming, { rescueSource: row.note });
  return { plan, file };
}

function memberRescueRows(state, draft) {
  if (!draft) return state.notes;
  return [
    ...state.drafts,
    ...state["note-conflicts"].filter((row) => row.kind === "memo-conflict-draft").map((row) => row.snapshot),
  ];
}

export async function previewVerifiedRecovery(db, inputs) {
  const checked = await inspectRecoveryInputs(inputs);
  if (checked.state !== "matches" || isTransfer(checked.decoded.manifest))
    throw new Error("完全復旧には照合済みの確定記録が必要です");
  const { decoded, archiveSha256, receiptSha256, sequence } = checked;
  return makePlan(db, decoded, { recovery: { archiveSha256, receiptSha256, sequence } });
}

async function makePlan(db, incoming, authority = {}) {
  if (await get(db, "control", "pendingReadback"))
    throw new Error("SAVE_UNKNOWN: 先の世代を開いて読戻しを完了してください");
  const base = await currentWorkspace(db);
  if (authority.rescueSource)
    checkRescueDestination(base, incoming.state.notes[0], authority.rescueSource);
  const state = await mergeProtected(base.state, incoming.state);
  const coverage = combineCoverage(base.coverage, incoming.manifest.coverage);
  const plan = {
    base,
    incoming,
    state,
    coverage,
    kind: coverageOf(coverage),
    checkpoint: null,
    checkpointDigest: null,
  };
  restorePlans.set(plan, {
    db, ...authority, base: structuredClone(base), state: structuredClone(state),
    coverage: { ...coverage }, checkpoint: null, staged: null, committing: false,
  });
  return plan;
}

function checkRescueDestination(base, note, source) {
  const { format, generation, noteId, originalNoteId } = note.rescueOrigin;
  const deleted = new Set(base.state["note-tombstones"].map((row) => row.noteId));
  if (deleted.has(note.id) || base.state.notes.some((row) => row.id === note.id))
    throw new Error("新しい救済IDが復元先で使われています");
  if (format === "isolated-draft") {
    const hasDraft = memberRescueRows(base.state, true).some((row) => same(row, source));
    if (generation !== base.id || !hasDraft)
      throw new Error("現在の隔離世代で退避原稿を確認できません");
    return;
  }
  const sourceIds = new Set([noteId, originalNoteId]);
  if (!["portable-zip", "mnbackup-v1"].includes(format) || source.deletedAt != null ||
      [...sourceIds].some((id) => deleted.has(id)) ||
      base.state.notes.some((row) => sourceIds.has(row.id) && row.deletedAt != null))
    throw new Error("復元先の履歴からこの原稿の救済を停止しました");
}

function requiredPlan(db, plan) {
  const approvedPlan = restorePlans.get(plan);
  if (approvedPlan?.db !== db || approvedPlan.committing)
    throw new Error("この復元先で作成した有効な復元計画が必要です");
  return approvedPlan;
}

async function checkDestination(db, expected) {
  if (await get(db, "control", "pendingReadback"))
    throw new Error("SAVE_UNKNOWN: 先の世代を開いて読戻しを完了してください");
  const active = await currentWorkspace(db);
  if (active.id !== expected.id)
    throw new Error("プレビュー後に復元先が変更されました");
  return active;
}

async function stageGeneration(db, { state, coverage }) {
  const id = crypto.randomUUID();
  const record = {
    data: await materialize(state),
    coverage,
    digest: await sha(await encode(state, coverage, id)),
  };
  await add(db, "generations", id, record);
  await readStagedGeneration(db, id, record.digest);
  return { id, digest: record.digest };
}

async function readStagedGeneration(db, id, digest) {
  const staged = await get(db, "generations", id);
  if (staged?.digest !== digest)
    throw new Error("ステージング結果が一致しません");
  await verifyGeneration(id, staged, hydrate(staged.data));
  return staged;
}

export async function checkpoint(db, plan, selectionIsCurrent = () => true) {
  const approvedPlan = requiredPlan(db, plan);
  if (approvedPlan.staged) throw new Error("この計画は退避済みです");
  approvedPlan.committing = true;
  try {
    return await checkpointAndStage(db, plan, approvedPlan, selectionIsCurrent);
  } finally {
    approvedPlan.committing = false;
  }
}

async function checkpointAndStage(db, plan, approvedPlan, selectionIsCurrent) {
  if (!selectionIsCurrent()) throw new Error("選んだ原稿が変更されました");
  const { base } = approvedPlan;
  await checkDestination(db, base);
  const id = crypto.randomUUID(),
    file = await encode(
      base.state,
      base.coverage,
      base.id || "empty",
    );
  const digest = await sha(file);
  if (!selectionIsCurrent()) throw new Error("選んだ原稿が変更されました");
  await add(db, "checkpoints", id, await file.arrayBuffer());
  const readback = new Blob([await get(db, "checkpoints", id)]);
  if ((await sha(readback)) !== digest)
    throw new Error("退避物を確認できません");
  await decode(readback);
  approvedPlan.staged = await stageGeneration(db, approvedPlan);
  if (!selectionIsCurrent()) throw new Error("選んだ原稿が変更されました");
  approvedPlan.checkpoint = { id, digest };
  plan.checkpoint = id;
  plan.checkpointDigest = digest;
  return readback;
}
export async function commit(db, plan, approved, inputs, selectionIsCurrent = () => true) {
  const approvedPlan = requiredPlan(db, plan);
  if (approved !== true || !approvedPlan.checkpoint || !approvedPlan.staged)
    throw new Error("退避と承認が必要です");
  approvedPlan.committing = true;
  try {
    return await activatePlan(db, approvedPlan, inputs, selectionIsCurrent);
  } finally {
    restorePlans.delete(plan);
  }
}

async function activatePlan(db, plan, inputs, selectionIsCurrent) {
  if (!selectionIsCurrent()) throw new Error("選んだ原稿が変更されました");
  const { checkpoint, staged, recovery, protectedTransfer } = plan;
  const base = await checkDestination(db, plan.base);
  if (plan.transfer) await requireFreshProfile();
  if (recovery) {
    if (!inputs) throw new Error("承認時に完全バックアップと確定記録を再照合してください");
    const checked = await inspectRecoveryInputs(inputs);
    const { archiveSha256, receiptSha256, sequence } = checked;
    if (checked.state !== "matches" || !same(recovery, { archiveSha256, receiptSha256, sequence }))
      throw new Error("計画作成後に完全バックアップまたは確定記録が変更されました");
  }
  const check = await get(db, "checkpoints", checkpoint.id);
  if (!check || (await sha(check)) !== checkpoint.digest)
    throw new Error("退避物の照合に失敗しました");
  const { id, digest } = staged;
  const verified = await readStagedGeneration(db, id, digest);
  const transferKey = protectedTransfer && readTrialContext().editorTransferKey;
  const tx = db.transaction(["control", "checkpoints", "generations"], "readwrite", { durability: "strict" }),
    done = finished(tx),
    control = tx.objectStore("control");
  let changed = false;
  const saved = tx.objectStore("checkpoints").get(checkpoint.id),
    stagedReadback = tx.objectStore("generations").get(id),
    pending = control.get("pendingReadback"),
    ticket = transferKey ? control.get(transferKey) : null,
    active = control.get("active");
  active.onsuccess = () => {
    if (
      !selectionIsCurrent() || (active.result ?? null) !== base.id ||
      pending.result || (ticket && (!ticket.result ||
        !same(ticket.result, { phase: "requested", ticket: protectedTransfer.ticket }))) ||
      !equalCheckpoint(saved.result, check) ||
      !equalGeneration(stagedReadback.result, verified)
    ) {
      changed = true;
      tx.abort();
      return;
    }
    control.put(id, "active");
    if (protectedTransfer) {
      const { bytes, ...proof } = protectedTransfer;
      const archiveKey = "protected-source:" + proof.ticket;
      tx.objectStore("checkpoints").add(bytes, archiveKey);
      control.put({ ...proof, archiveKey, phase: "isolated", isolationGeneration: id, isolationDigest: digest }, transferKey);
    }
    control.add(
      {
        previous: base.id,
        checkpoint: checkpoint.id,
        id,
        digest,
        sourceRecovery: recovery ?? null,
      },
      "receipt:" + id,
    );
    control.add(id, "pendingReadback");
  };
  try {
    await done;
  } catch (err) {
    if (changed) throw new Error("復元先または退避物が変更されました");
    throw err;
  }
  try {
    const actual = await inspectAndConfirm(db);
    if (actual.id !== id) throw new Error();
    return { id, status: "COMMITTED", checkpoint: checkpoint.id };
  } catch {
    throw new Error(
      "SAVE_UNKNOWN: 確定後の読戻し結果を確認できません。自動再試行を停止しました",
    );
  }
}

function equalGeneration(actual, expected) {
  if (!actual || actual.digest !== expected.digest || !actual.data) return false;
  const { attachments, ...rows } = actual.data;
  const { attachments: originals, ...originalRows } = expected.data;
  if (!Array.isArray(attachments) || attachments.length !== originals.length ||
      !same(rows, originalRows) || !same(actual.coverage, expected.coverage)) return false;
  return originals.every(({ bytes, ...meta }, index) => {
    const { bytes: savedBytes, ...savedMeta } = attachments[index];
    return same(meta, savedMeta) && equalCheckpoint(savedBytes, bytes);
  });
}

function equalCheckpoint(actual, expected) {
  if (!(actual instanceof ArrayBuffer) || actual.byteLength !== expected.byteLength) return false;
  const bytes = new Uint8Array(expected);
  return new Uint8Array(actual).every((byte, index) => byte === bytes[index]);
}

export async function readVerifiedEditorTransfer(db, expected) {
  const { editorTransferKey } = readTrialContext();
  const transfer = await get(db, "control", editorTransferKey);
  if (!transfer || !same(transfer, expected) ||
      await get(db, "control", "pendingReadback") ||
      (await get(db, "control", "active")) !== transfer.isolationGeneration)
    throw new Error("移行候補の隔離世代を確認できません");
  const verified = await get(db, "control", "verified:" + transfer.isolationGeneration);
  if (verified?.status !== "COMMITTED" || verified.digest !== transfer.isolationDigest)
    throw new Error("隔離世代を読み戻して確定してください");
  const bytes = await get(db, "checkpoints", transfer.archiveKey);
  if (!(bytes instanceof ArrayBuffer) || await sha(bytes) !== transfer.archiveSha256)
    throw new Error("移行元の保管原本を確認できません");
  const original = await decode(new Blob([bytes]));
  if (transferIdentity(original, transfer.ticket) !== transfer.sourceGeneration)
    throw new Error("移行元の保存世代が一致しません");
  const generation = await readStagedGeneration(db, transfer.isolationGeneration, transfer.isolationDigest);
  const state = hydrate(generation.data);
  const isolated = await decode(await encode(state, generation.coverage, transfer.isolationGeneration));
  if (isolated.kind !== "complete" || !same(original.manifest.inventory, isolated.manifest.inventory))
    throw new Error("原本と隔離候補の全件照合が一致しません");
  return { transfer, original, bytes, generation, state };
}

export async function advanceEditorTransfer(db, proof, next, sourceCheckBytes) {
  if (next.phase === "active")
    throw new Error("HOLD: 移行元への書込みを確定完了まで遮断する証明がありません。旧領域と候補を保持してください。");
  const { editorTransferKey, editorActivationKey, pointerKey, switchHead } = readTrialContext();
  const { transfer, bytes, generation } = proof;
  const tx = db.transaction(["control", "checkpoints", "generations"], "readwrite", { durability: "strict" });
  const done = finished(tx);
  const control = tx.objectStore("control");
  const checkpoints = tx.objectStore("checkpoints");
  const stored = control.get(editorTransferKey);
  const pending = control.get("pendingReadback");
  const active = control.get("active");
  const head = control.get(switchHead);
  const activation = control.get(editorActivationKey);
  const verified = control.get("verified:" + transfer.isolationGeneration);
  const original = checkpoints.get(transfer.archiveKey);
  const isolated = tx.objectStore("generations").get(transfer.isolationGeneration);
  isolated.onsuccess = () => {
    if (!stored.result || !same(stored.result, transfer) || active.result !== transfer.isolationGeneration ||
        pending.result || head.result || activation.result !== undefined || verified.result?.status !== "COMMITTED" ||
        verified.result.digest !== transfer.isolationDigest ||
        localStorage.getItem(pointerKey) !== null || !equalCheckpoint(original.result, bytes) ||
        !equalGeneration(isolated.result, generation)) {
      tx.abort();
      return;
    }
    if (sourceCheckBytes) checkpoints.add(sourceCheckBytes, next.sourceCheckKey);
    control.put(next, editorTransferKey);
  };
  await done;
}

export async function inspectAndConfirm(db) {
  const actual = await currentWorkspace(db);
  if (!actual.id) return actual;
  const receipt = await get(db, "control", "receipt:" + actual.id);
  if (
    !receipt ||
    (await sha(await encode(actual.state, actual.coverage, actual.id))) !==
      receipt.digest
  )
    throw new Error("SAVE_UNKNOWN: 原受領票と世代の読戻しが一致しません");
  const tx = db.transaction("control", "readwrite"),
    done = finished(tx),
    control = tx.objectStore("control");
  const pending = control.get("pendingReadback"),
    active = control.get("active");
  active.onsuccess = () => {
    if (
      active.result !== actual.id ||
      (pending.result && pending.result !== actual.id)
    ) {
      tx.abort();
      return;
    }
    if (pending.result === actual.id) {
      control.delete("pendingReadback");
      control.put(
        { status: "COMMITTED", digest: receipt.digest },
        "verified:" + actual.id,
      );
    }
  };
  await done;
  return actual;
}
export async function exportActive(db, requireRecovery = false) {
  const active = await currentWorkspace(db);
  if (!active.id) throw new Error("隔離復元領域は空です");
  if ((await get(db, "control", "verified:" + active.id))?.status !== "COMMITTED")
    throw new Error("SAVE_UNKNOWN: 保存済みの世代を開いて読戻しを完了してください");
  if (requireRecovery && !(await get(db, "control", "receipt:" + active.id))?.sourceRecovery)
    throw new Error("確定記録を使って照合した完全隔離復旧を先に確定してください。");
  return encode(active.state, active.coverage, active.id);
}
export async function readCheckpoint(db, id) {
  const bytes = await get(db, "checkpoints", id);
  if (!bytes) throw new Error("退避物がありません");
  const file = new Blob([bytes]);
  await decode(file);
  return file;
}
export async function checkpointIds(db) {
  const tx = db.transaction("checkpoints", "readonly"),
    done = finished(tx);
  const read = tx.objectStore("checkpoints").getAllKeys();
  await done;
  return read.result;
}
