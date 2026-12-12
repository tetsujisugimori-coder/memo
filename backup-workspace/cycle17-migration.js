import { decode, encode, safeData, same, sha } from "./archive.js";

const prefix = "srl17-synthetic-migration:";
const records = "records";
const archives = "archives";
const duration = 5 * 60 * 1000;
const observationDuration = 60 * 1000;
const coverage = { stores: true, soleClient: true, draftsStable: true, settingsStable: true,
  externalSettled: true, ownerQuiescent: true };

function hold(message) {
  throw new Error("HOLD: " + message);
}

function request(result) {
  return new Promise((resolve, reject) => {
    result.onsuccess = () => resolve(result.result);
    result.onerror = () => reject(result.error);
  });
}

function finished(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction interrupted"));
  });
}

function open(name, initialize) {
  const pending = indexedDB.open(name, 1);
  pending.onupgradeneeded = () => {
    if (!initialize) return pending.transaction.abort();
    pending.result.createObjectStore(records);
    pending.result.createObjectStore(archives);
  };
  return request(pending);
}

// All control transitions and both writer entry points serialize on the same IndexedDB stores.
async function transact(db, mode, operation, { archiveKey, observationKey } = {}) {
  const tx = db.transaction([records, archives], mode, { durability: "strict" });
  const done = finished(tx);
  const table = tx.objectStore(records);
  const evidence = tx.objectStore(archives);
  try {
    const [meta, source, active, archive, storedObservation] = await Promise.all([
      ...["meta", "source", "active"].map(key => request(table.get(key))),
      archiveKey ? request(evidence.get(archiveKey)) : undefined,
      observationKey ? request(table.get(observationKey)) : undefined,
    ]);
    const value = operation({ tx, table, evidence, meta, source, active, archive, storedObservation });
    await done;
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* Transaction already finished. */ }
    await done.catch(() => {});
    throw error;
  }
}

const hashJson = value => sha(new TextEncoder().encode(JSON.stringify(safeData(value))));

async function pack(state, generation) {
  const file = await encode(structuredClone(state), coverage, generation);
  const { state: verified, manifest, kind } = await decode(file);
  if (kind !== "complete") hold("添付を含む全件照合が成立しません。");
  const bytes = await file.arrayBuffer();
  return { file, bytes, digest: await sha(bytes), fingerprint: await hashJson(manifest.inventory), state: verified };
}

const sourceIdentity = ({ identity, version, fingerprint }) => ({ identity, version, fingerprint });
const sourceMatches = (source, expected) => Boolean(source && same(sourceIdentity(source), expected));
function equalBytes(a, b) {
  if (!(a instanceof ArrayBuffer) || a.byteLength !== b.byteLength) return false;
  const expected = new Uint8Array(b);
  return new Uint8Array(a).every((byte, index) => byte === expected[index]);
}
const revisionKey = item => `${item.identity}:revision:${item.version}`;
const observationKey = observation => "observation:" + observation.id;

async function fingerprints(state) {
  const rows = new Map();
  for (const note of state.notes) rows.set(note.id, { note, assets: [], tombstone: null });
  for (const tombstone of state["note-tombstones"])
    rows.set(tombstone.noteId, { note: null, assets: [], tombstone });
  for (const { id, memoId, blob, ...fields } of state.attachments)
    rows.get(memoId).assets.push([id, await hashJson({ fields, type: blob.type, sha256: await sha(blob) })]);
  for (const row of rows.values()) {
    row.assets.sort(([a], [b]) => a < b ? -1 : 1);
    row.fingerprint = await hashJson(row);
  }
  return rows;
}

async function compare(base, source, active) {
  const [baseline, older, newer] = await Promise.all([base, source, active].map(fingerprints));
  const notes = [];
  for (const id of new Set([...baseline.keys(), ...older.keys()])) {
    const before = baseline.get(id), old = older.get(id), current = newer.get(id);
    if (before?.fingerprint === old?.fingerprint) continue;
    const fields = [];
    if (!before?.note && old?.note) fields.push("new-note");
    if (before?.note && !old?.note) fields.push(old?.tombstone ? "deletion" : "missing-note");
    if (!same(before?.tombstone ?? null, old?.tombstone ?? null)) fields.push("tombstone");
    if (before?.note && old?.note) {
      for (const key of ["body", "title", "tags", "collectionId", "deletedAt"])
        if (!same(before.note[key] ?? null, old.note[key] ?? null)) fields.push(key);
      if (before.note.revision === old.note.revision) fields.push("same-revision-different-content");
      if ((before.note.revision ?? 0) < (old.note.revision ?? 0)) fields.push("higher-revision");
    }
    const oldAssets = new Map(old?.assets), beforeAssets = new Map(before?.assets);
    if ([...oldAssets.keys()].some(asset => !beforeAssets.has(asset))) fields.push("attachment-added");
    if ([...beforeAssets.keys()].some(asset => !oldAssets.has(asset))) fields.push("attachment-removed");
    if ([...oldAssets].some(([asset, digest]) => beforeAssets.has(asset) && digest !== beforeAssets.get(asset)))
      fields.push("attachment-changed");
    if (before?.fingerprint !== current?.fingerprint && current?.fingerprint !== old?.fingerprint) fields.push("both-edited");
    notes.push({ id, fields, sourceRevision: old?.note?.revision ?? null, activeRevision: current?.note?.revision ?? null,
      sourceFingerprint: old?.fingerprint ?? null, activeFingerprint: current?.fingerprint ?? null });
  }
  const datasets = ["collections", "tags", "note-conflicts", "drafts", "theme"]
    .filter(key => !same(base[key], source[key]));
  const status = notes.some(row => row.fields.includes("missing-note")) ? "UNKNOWN" : (notes.length || datasets.length ? "CHANGED" : "MATCH");
  return { status, notes, datasets };
}

export async function openMigrationLab(label) {
  if (!/^[a-z\d-]{1,100}$/.test(label)) throw new Error("合成試験領域の識別子が不正です。");
  const name = prefix + label;
  const db = await open(name, true);
  const operator = crypto.randomUUID();
  const plans = new WeakMap();
  const read = () => transact(db, "readonly", ({ meta, source, active }) => ({ meta, source, active }));
  const update = (operation, lookup) => transact(db, "readwrite", operation, lookup);
  const putArchive = (store, key, item) => store.add({ bytes: item.bytes, digest: item.digest, fingerprint: item.fingerprint }, key);
  async function readArchive(key) {
    const tx = db.transaction(archives, "readonly");
    const item = await request(tx.objectStore(archives).get(key));
    if (!(item?.bytes instanceof ArrayBuffer) || await sha(item.bytes) !== item.digest) hold("保持原本のSHA-256が一致しません。");
    return { ...item, file: new Blob([item.bytes], { type: "application/octet-stream" }) };
  }
  function requireStop(meta, source, observation) {
    const stop = meta?.stop;
    const now = Date.now();
    if (!stop || !sourceMatches(source, stop.source) || now >= stop.expiresAt ||
        !observation?.stop || !same(stop, observation.stop) || observation.observer === stop.operator ||
        !/^[a-f\d-]{36}$/.test(observation.id) ||
        !/^[a-f\d-]{36}$/.test(observation.observer) || !Number.isSafeInteger(observation.observedAt) ||
        observation.observedAt < stop.startedAt || observation.observedAt > now || now - observation.observedAt >= observationDuration)
      hold("現在の書込み停止または別接続の確認票を確認できません。");
  }
  function requireObserved(observation, stored) {
    if (!stored || !same(stored, observation)) hold("今回の停止を読んだ別接続の原票を確認できません。");
  }
  function requireBinding(meta, source, binding, storedObservation) {
    if (!meta?.binding || !binding || !same(meta.binding, binding) || !sourceMatches(source, binding.source) ||
        Date.now() >= binding.expiresAt)
      hold("受付・移行元・候補・承認期限の組が変わりました。");
    requireStop(meta, source, binding.observation);
    requireObserved(binding.observation, storedObservation);
  }
  async function write(key, expectedVersion, state) {
    const packed = await pack(state, crypto.randomUUID());
    return update(({ table, evidence, meta, source, active }) => {
      const actual = key === "source" ? source : active;
      if (!actual || actual.version !== expectedVersion) hold("保存対象の世代が変わりました。");
      if (key === "source" && meta.stop) hold("旧領域は書込み停止中です。");
      if (key === "active" && meta.phase !== "active") hold("移行先を確定してください。");
      const next = { ...actual, version: actual.version + 1, fingerprint: packed.fingerprint, state: packed.state };
      table.put(next, key);
      putArchive(evidence, revisionKey(next), packed);
      return sourceIdentity(next);
    });
  }
  return Object.freeze({
    inspect: read,
    close: () => db.close(),
    async seed(state) {
      const identity = crypto.randomUUID();
      const packed = await pack(state, identity);
      return update(({ table, evidence, source }) => {
        if (source) hold("既存の試験領域を保持しました。");
        table.add({ phase: "ready", generation: 0 }, "meta");
        const first = { identity, version: 1, fingerprint: packed.fingerprint, state: packed.state };
        table.add(first, "source");
        putArchive(evidence, revisionKey(first), packed);
      });
    },
    writeSource: (version, state) => write("source", version, state),
    writeActive: (version, state) => write("active", version, state),
    async stage() {
      const { meta: prior, source: observed } = await read();
      if (!observed || prior.stop || prior.phase === "active") hold("現時点で事前移行を開始できません。");
      const ticket = crypto.randomUUID();
      const packed = await pack(observed.state, ticket);
      const archiveKey = "preliminary:" + ticket;
      return update(({ table, evidence, meta, source }) => {
        if (!meta || !same(meta, prior) || !sourceMatches(source, sourceIdentity(observed)) || packed.fingerprint !== source.fingerprint)
          hold("事前採取中に移行元が変わりました。");
        const preliminary = { archiveKey, source: sourceIdentity(source), digest: packed.digest };
        const next = { phase: "staged", generation: meta.generation + 1, ticket, preliminary };
        putArchive(evidence, archiveKey, packed);
        table.put(next, "meta");
        return next;
      });
    },
    freeze() {
      return update(({ table, meta, source }) => {
        if (meta?.phase !== "staged") hold("事前移行を行ってから停止してください。");
        const startedAt = Date.now();
        const stop = { id: crypto.randomUUID(), operator, startedAt, expiresAt: startedAt + duration, source: sourceIdentity(source) };
        table.put({ ...meta, phase: "frozen", stop }, "meta");
        return stop;
      });
    },
    async observeStop() {
      const observerDb = await open(name, false);
      try {
        const observation = await transact(observerDb, "readonly", ({ meta, source }) => {
          const observedAt = Date.now();
          if (!meta?.stop || meta.stop.operator === operator || observedAt >= meta.stop.expiresAt ||
              !sourceMatches(source, meta.stop.source)) hold("別の試験接続から現在の停止を確認してください。");
          return { id: crypto.randomUUID(), stop: meta.stop, observer: operator, observedAt };
        });
        await transact(observerDb, "readwrite", ({ table, meta, source }) => {
          requireStop(meta, source, observation);
          table.add(observation, observationKey(observation));
        });
        return observation;
      } finally { observerDb.close(); }
    },
    async finalCapture(observation) {
      const { meta: prior, source: observed } = await read();
      if (prior?.phase !== "frozen") hold("停止確認後に最終採取してください。");
      requireStop(prior, observed, observation);
      const archiveKey = "final:" + prior.ticket;
      const packed = await pack(observed.state, archiveKey);
      const preliminary = await readArchive(prior.preliminary.archiveKey);
      const { state: preState } = await decode(preliminary.file);
      const delta = await compare(preState, packed.state, preState);
      if (delta.status === "UNKNOWN") hold("削除履歴のない原稿欠落を確認しました。保管原本を保持してください。");
      return update(({ table, evidence, meta, source, storedObservation }) => {
        if (!meta || !same(meta, prior) || !sourceMatches(source, sourceIdentity(observed)) || packed.fingerprint !== source.fingerprint)
          hold("最終採取中に対象が変わりました。");
        requireStop(meta, source, observation);
        requireObserved(observation, storedObservation);
        const binding = { ticket: meta.ticket, generation: meta.generation, source: sourceIdentity(source), observation,
          candidateFingerprint: packed.fingerprint, archiveSha256: packed.digest, archiveKey,
          expiresAt: Math.min(meta.stop.expiresAt, observation.observedAt + observationDuration) };
        putArchive(evidence, archiveKey, packed);
        table.put({ ...meta, phase: "final", binding, delta }, "meta");
        return { binding, delta };
      }, { observationKey: observationKey(observation) });
    },
    approve(binding, explicit) {
      if (!binding?.observation || explicit !== true) hold("今回の照合済み候補への明示承認が必要です。");
      return update(({ table, meta, source, storedObservation }) => {
        if (meta?.phase !== "final") hold("最終取得済みの承認待ち候補がありません。");
        requireBinding(meta, source, binding, storedObservation);
        const approval = { binding, id: crypto.randomUUID(), approvedAt: Date.now() };
        table.put({ ...meta, phase: "approved", approval }, "meta");
        return approval;
      }, { observationKey: observationKey(binding.observation) });
    },
    async activate(approval, { fault } = {}) {
      const { meta } = await read();
      if (meta?.phase !== "approved" || !approval || !same(meta.approval, approval)) hold("今回の承認を確認できません。");
      const binding = approval.binding;
      const candidate = await readArchive(binding.archiveKey);
      const { state, manifest } = await decode(candidate.file);
      if (candidate.digest !== binding.archiveSha256 || candidate.fingerprint !== binding.candidateFingerprint ||
          await hashJson(manifest.inventory) !== binding.candidateFingerprint)
        hold("保護候補の全件照合が一致しません。");
      const receipt = await update(({ table, evidence, meta: current, source, active, tx, archive, storedObservation }) => {
        if (current?.phase !== "approved" || active || !same(current.approval, approval)) hold("承認または確定状況が変わりました。");
        requireBinding(current, source, binding, storedObservation);
        if (archive?.digest !== binding.archiveSha256 || archive.fingerprint !== binding.candidateFingerprint ||
            !equalBytes(archive.bytes, candidate.bytes)) hold("確定時の保管原本が変わりました。");
        const first = { identity: "candidate:" + binding.ticket, version: 1, fingerprint: candidate.fingerprint, state };
        table.add(first, "active");
        putArchive(evidence, revisionKey(first), candidate);
        const receipt = { ticket: binding.ticket, generation: binding.generation, archiveSha256: binding.archiveSha256,
          approvalId: approval.id, committedAt: Date.now() };
        const saved = table.put({ ...current, phase: "active", receipt }, "meta");
        if (fault === "before-commit") saved.addEventListener("success", () => tx.abort());
        return receipt;
      }, { archiveKey: binding.archiveKey, observationKey: observationKey(binding.observation) });
      if (fault === "after-commit") throw new Error("SAVE_UNKNOWN: 確定後の応答がありません。読戻しを確認してください。");
      const { meta: readback } = await read();
      if (!readback?.receipt || !same(readback.receipt, receipt)) throw new Error("SAVE_UNKNOWN: 受領票を読戻せません。");
      return receipt;
    },
    releaseStop() {
      return update(({ table, meta }) => {
        if (!meta?.stop) hold("現在の停止票がありません。");
        const { stop, ...rest } = meta;
        table.put({ ...rest, phase: meta.phase === "active" ? "active" : "held", releasedStop: stop }, "meta");
      });
    },
    async compareAfterCutover() {
      try {
        const { meta, source, active } = await read();
        if (!source || !active || meta?.phase !== "active") return { status: "UNKNOWN", reason: "監視対象または確定世代がありません。" };
        const baseline = await readArchive(meta.binding.archiveKey);
        if (baseline.digest !== meta.binding.archiveSha256) hold("比較元を照合できません。");
        const { state } = await decode(baseline.file);
        const [sourceCopy, activeCopy] = await Promise.all([source, active].map(row => pack(row.state, row.identity)));
        if (sourceCopy.fingerprint !== source.fingerprint || activeCopy.fingerprint !== active.fingerprint)
          hold("監視中の原稿と指紋が一致しません。");
        return { ...await compare(state, sourceCopy.state, activeCopy.state), source, active };
      } catch (error) { return { status: "UNKNOWN", reason: error.message }; }
    },
    async planRescue(noteId, shown) {
      const status = await this.compareAfterCutover();
      if (shown && (!shown.source || !shown.active || !sourceMatches(status.source, sourceIdentity(shown.source)) ||
          !sourceMatches(status.active, sourceIdentity(shown.active)))) hold("表示中の比較が変わりました。差分を読み直してください。");
      const change = status.notes?.find(row => row.id === noteId);
      const note = status.source?.state.notes.find(row => row.id === noteId);
      if (status.status !== "CHANGED" || !change || !note) hold("照合済みの救済対象原稿が見つかりません。");
      const plan = Object.freeze({ planId: crypto.randomUUID(), ...change });
      plans.set(plan, status);
      return plan;
    },
    async exportRescue(plan) {
      const status = plans.get(plan);
      if (!status) hold("現在表示中の比較から救済してください。");
      return pack(status.source.state, "rescue:" + plan.planId);
    },
    async adoptRescue(plan, explicit) {
      const status = plans.get(plan);
      if (!status || explicit !== true) hold("現在表示中の差分と明示選択が必要です。");
      const state = structuredClone(status.active.state);
      const selected = status.source.state.notes.find(row => row.id === plan.id);
      const id = crypto.randomUUID();
      const collectionId = crypto.randomUUID();
      const now = Date.now();
      const assets = status.source.state.attachments.filter(row => row.memoId === selected.id)
        .map(row => ({ ...row, sourceId: row.id, id: crypto.randomUUID(), memoId: id }));
      const body = globalThis.MemoNexusAttachmentUtils.remapImportedAttachmentReferences(selected.body, assets);
      state.collections.push({ id: collectionId, name: "第17次の救済原稿", parentId: null, sortOrder: 0, createdAt: now, updatedAt: now });
      const tags = selected.tags.map(tagId => {
        const old = status.source.state.tags.find(tag => tag.id === tagId);
        const existing = state.tags.find(tag => tag.id === tagId);
        if (existing && same(old, existing)) return tagId;
        const copied = { ...old, id: crypto.randomUUID() };
        state.tags.push(copied);
        return copied.id;
      });
      state.notes.push({ ...selected, id, body, collectionId, tags, revision: 1, createdAt: now, updatedAt: now, deletedAt: null });
      state.attachments.push(...assets.map(({ sourceId, ...row }) => row));
      const archive = await this.exportRescue(plan);
      const packed = await pack(state, "rescue-target:" + id);
      const receipt = await update(({ table, evidence, meta, source, active }) => {
        if (meta?.phase !== "active" || !sourceMatches(source, sourceIdentity(status.source)) ||
            !sourceMatches(active, sourceIdentity(status.active))) hold("確認後に旧領域または現在の正本が変わりました。");
        putArchive(evidence, "rescue-source:" + id, archive);
        const nextActive = { ...active, state: packed.state, version: active.version + 1, fingerprint: packed.fingerprint };
        table.put(nextActive, "active");
        putArchive(evidence, revisionKey(nextActive), packed);
        const next = { id, sourceNoteId: selected.id, sourceRevision: plan.sourceRevision, activeFingerprint: plan.activeFingerprint,
          activeRevision: plan.activeRevision, archiveSha256: archive.digest, committedAt: Date.now() };
        table.add(next, "rescue-receipt:" + id);
        return next;
      });
      plans.delete(plan);
      return receipt;
    },
    readArchive,
  });
}
