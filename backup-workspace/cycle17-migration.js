import { decode, encode, safeData, same, sha } from "./archive.js";

const prefix = "srl17-synthetic-migration:";
const records = "records";
const archives = "archives";
const duration = 5 * 60 * 1000;
const observationDuration = 60 * 1000;
const monitorBatchSize = 16;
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
async function transact(db, mode, operation, { archiveKey, observationKey, receiptKey } = {}) {
  const tx = db.transaction([records, archives], mode, { durability: "strict" });
  const done = finished(tx);
  const table = tx.objectStore(records);
  const evidence = tx.objectStore(archives);
  try {
    const [meta, source, active, monitor, archive, storedObservation, storedReceipt] = await Promise.all([
      ...["meta", "source", "active", "monitor"].map(key => request(table.get(key))),
      archiveKey ? request(evidence.get(archiveKey)) : undefined,
      observationKey ? request(table.get(observationKey)) : undefined,
      receiptKey ? request(table.get(receiptKey)) : undefined,
    ]);
    const value = operation({ tx, table, evidence, meta, source, active, monitor, archive, storedObservation, storedReceipt });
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
const rescueReceiptKey = operationId => "rescue-operation:" + operationId;
const monitorArchiveKey = (ticket, version) => `monitor-source:${ticket}:${version}`;
const deleted = row => Boolean(row?.tombstone || row?.note?.deletedAt != null);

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
    if (old?.note) {
      if (!deleted(before) && deleted(old)) fields.push("deletion");
      if (deleted(before) && !deleted(old)) fields.push("restored-note");
    }
    if (before?.note && old?.note) {
      for (const key of ["body", "title", "tags", "collectionId", "deletedAt"])
        if (!same(before.note[key] ?? null, old.note[key] ?? null)) fields.push(key);
      if (before.note.revision === old.note.revision) fields.push("same-revision-different-content");
      if ((before.note.revision ?? 0) < (old.note.revision ?? 0)) fields.push("higher-revision");
    }
    const oldAssets = new Map(old?.assets), beforeAssets = new Map(before?.assets);
    const attachmentChanges = [];
    if ([...oldAssets.keys()].some(asset => !beforeAssets.has(asset))) attachmentChanges.push("attachment-added");
    if ([...beforeAssets.keys()].some(asset => !oldAssets.has(asset))) attachmentChanges.push("attachment-removed");
    if ([...oldAssets].some(([asset, digest]) => beforeAssets.has(asset) && digest !== beforeAssets.get(asset)))
      attachmentChanges.push("attachment-changed");
    fields.push(...attachmentChanges);
    if (attachmentChanges.length && before?.note && old?.note && same(before.note, old.note))
      fields.push("attachment-only");
    if (before?.fingerprint !== current?.fingerprint && current?.fingerprint !== old?.fingerprint) {
      fields.push("both-edited");
      if (deleted(current) !== deleted(old) && (deleted(current) || deleted(old))) fields.push("delete-edit-conflict");
    }
    notes.push({ id, fields, canAdopt: Boolean(old?.note && !deleted(old)),
      sourceRevision: old?.note?.revision ?? null, activeRevision: current?.note?.revision ?? null,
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
  const read = () => transact(db, "readonly", ({ meta, source, active, monitor }) => ({ meta, source, active, monitor }));
  const update = (operation, lookup) => transact(db, "readwrite", operation, lookup);
  const putArchive = (store, key, item) => store.add({ bytes: item.bytes, digest: item.digest, fingerprint: item.fingerprint }, key);
  async function readArchive(key) {
    const tx = db.transaction(archives, "readonly");
    const item = await request(tx.objectStore(archives).get(key));
    if (!(item?.bytes instanceof ArrayBuffer) || await sha(item.bytes) !== item.digest) hold("保持原本のSHA-256が一致しません。");
    return { ...item, file: new Blob([item.bytes], { type: "application/octet-stream" }) };
  }
  async function verifiedArchive(key, expectedFingerprint, expectedDigest) {
    const archive = await readArchive(key);
    const { state, manifest, kind } = await decode(archive.file);
    if (kind !== "complete" || archive.fingerprint !== await hashJson(manifest.inventory) ||
        (expectedFingerprint && archive.fingerprint !== expectedFingerprint) ||
        (expectedDigest && archive.digest !== expectedDigest))
      hold("比較原本の指紋が一致しません。");
    return { ...archive, state };
  }
  async function compareCurrent({ meta, source, active }) {
    if (!source || !active || meta?.phase !== "active") hold("監視対象または確定世代がありません。");
    const binding = meta.binding;
    const baseline = await verifiedArchive(binding.archiveKey, binding.candidateFingerprint, binding.archiveSha256);
    const [sourceCopy, activeCopy] = await Promise.all([source, active].map(row => pack(row.state, row.identity)));
    if (sourceCopy.fingerprint !== source.fingerprint || activeCopy.fingerprint !== active.fingerprint)
      hold("監視中の原稿と指紋が一致しません。");
    return { ...await compare(baseline.state, sourceCopy.state, activeCopy.state), source, active, binding };
  }
  function checkMonitorBinding(monitor, binding) {
    if (monitor && (!monitor.through || monitor.ticket !== binding.ticket || monitor.baselineSha256 !== binding.archiveSha256 ||
        monitor.through.identity !== binding.source.identity || monitor.through.version < binding.source.version))
      hold("監視票の比較元が今回の切替と一致しません。");
  }
  async function pollMonitor() {
    try {
      const observed = await read();
      const comparison = await compareCurrent(observed);
      const { binding, source, active } = comparison;
      if (comparison.status === "UNKNOWN") hold("現在の旧領域に履歴で説明できない欠落があります。");
      const previous = observed.monitor;
      checkMonitorBinding(previous, binding);
      const start = previous?.through ?? binding.source;
      if (source.identity !== start.identity || source.version < start.version)
        hold("旧領域の識別子または世代が監視票から退行しました。");
      let through = start;
      let prior = await verifiedArchive(revisionKey(start), start.fingerprint);
      const steps = [];
      const end = Math.min(source.version, start.version + monitorBatchSize);
      for (let version = start.version + 1; version <= end; version++) {
        const next = await verifiedArchive(revisionKey({ identity: start.identity, version }));
        const delta = await compare(prior.state, next.state, next.state);
        if (delta.status === "UNKNOWN") hold("旧領域の中間世代に履歴のない欠落があります。");
        through = { identity: start.identity, version, fingerprint: next.fingerprint };
        steps.push({ version, fingerprint: next.fingerprint, sha256: next.digest,
          status: delta.status, notes: delta.notes.map(({ id, fields }) => ({ id, fields })), datasets: delta.datasets });
        prior = next;
      }
      if (end === source.version && !sourceMatches(source, through)) hold("監視原本と旧領域の現在世代が一致しません。");
      return await update(({ table, meta, source: currentSource, active: currentActive, monitor }) => {
        if (meta?.phase !== "active" || !same(meta.binding, binding) || !same(monitor ?? null, previous ?? null) ||
            !sourceMatches(currentSource, sourceIdentity(source)) || !sourceMatches(currentActive, sourceIdentity(active)))
          hold("監視中に領域が変わりました。再照合してください。");
        const poll = (previous?.poll ?? 0) + 1;
        const next = { ticket: binding.ticket, baselineSha256: binding.archiveSha256, poll,
          checkedAt: Date.now(), through, active: sourceIdentity(active), sourceHead: source.version,
          status: end < source.version ? "BACKLOG" : comparison.status, steps };
        table.put(next, "monitor");
        for (const step of steps) table.add(step, monitorArchiveKey(binding.ticket, step.version));
        return next;
      });
    } catch (error) { return { status: "UNKNOWN", reason: error.message }; }
  }
  async function exportMonitorRevision(version) {
    const { meta, monitor } = await read();
    if (meta?.phase !== "active" || !monitor || !Number.isSafeInteger(version) ||
        version < meta.binding.source.version || version > monitor.through.version)
      hold("確認済みの旧領域世代を選択してください。");
    checkMonitorBinding(monitor, meta.binding);
    const key = revisionKey({ identity: monitor.through.identity, version });
    if (version === meta.binding.source.version) {
      await verifiedArchive(meta.binding.archiveKey, meta.binding.candidateFingerprint, meta.binding.archiveSha256);
      return verifiedArchive(key, meta.binding.source.fingerprint);
    }
    const observed = await readRecord(monitorArchiveKey(meta.ticket, version));
    if (!observed || observed.version !== version) hold("今回の照合で記録された旧領域世代を確認できません。");
    return verifiedArchive(key, observed.fingerprint, observed.sha256);
  }
  async function readRecord(key) {
    const tx = db.transaction(records, "readonly");
    const done = finished(tx);
    try { return await request(tx.objectStore(records).get(key)); }
    finally { await done; }
  }
  async function readRescueReceipt(operationId) {
    if (!/^[a-f\d]{64}$/.test(operationId)) hold("救済操作の識別子が不正です。");
    const receipt = await readRecord(rescueReceiptKey(operationId));
    if (!receipt) return null;
    if (receipt.operationId !== operationId) hold("救済受領票の識別子が一致しません。");
    await Promise.all([
      verifiedArchive("rescue-source:" + receipt.id, receipt.sourceArchiveFingerprint, receipt.archiveSha256),
      verifiedArchive(revisionKey(receipt.rescued), receipt.rescued.fingerprint),
    ]);
    return receipt;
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
    pollMonitor,
    exportMonitorRevision,
    readRescueReceipt,
    async readLastRescueReceipt() {
      const operationId = await readRecord("latest-rescue-operation");
      return operationId ? readRescueReceipt(operationId) : null;
    },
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
      try { return await compareCurrent(await read()); }
      catch (error) { return { status: "UNKNOWN", reason: error.message }; }
    },
    async planRescue(noteId, shown) {
      const status = await this.compareAfterCutover();
      if (shown && (!shown.source || !shown.active || !shown.binding || !status.binding ||
          !same(shown.binding, status.binding) || !sourceMatches(status.source, sourceIdentity(shown.source)) ||
          !sourceMatches(status.active, sourceIdentity(shown.active)))) hold("表示中の比較が変わりました。差分を読み直してください。");
      const change = status.notes?.find(row => row.id === noteId);
      if (status.status !== "CHANGED" || !change) hold("照合済みの救済対象原稿が見つかりません。");
      const note = status.source.state.notes.find(row => row.id === noteId);
      const tags = status.source.state.tags.filter(row => note?.tags.includes(row.id));
      const operationId = await hashJson([status.binding.ticket, noteId, change.sourceFingerprint, tags]);
      const plan = Object.freeze({ ...change, fields: Object.freeze(change.fields), operationId, planId: crypto.randomUUID() });
      plans.set(plan, status);
      return plan;
    },
    async exportRescue(plan) {
      const status = plans.get(plan);
      if (!status) hold("現在表示中の比較から救済してください。");
      return pack(status.source.state, "rescue:" + plan.operationId);
    },
    async adoptRescue(plan, explicit, { fault } = {}) {
      const status = plans.get(plan);
      if (!status || explicit !== true) hold("現在表示中の差分と明示選択が必要です。");
      if (!plan.canAdopt) hold("旧領域の削除は原本を別保存して確認してください。現在の正本を変更しません。");
      const alreadyCommitted = await readRescueReceipt(plan.operationId);
      if (alreadyCommitted) return alreadyCommitted;
      const binding = status.binding;
      const baseline = await verifiedArchive(binding.archiveKey, binding.candidateFingerprint, binding.archiveSha256);
      const state = structuredClone(status.active.state);
      const selected = status.source.state.notes.find(row => row.id === plan.id);
      const id = crypto.randomUUID();
      const collectionId = crypto.randomUUID();
      const now = Date.now();
      const assets = status.source.state.attachments.filter(row => row.memoId === selected.id)
        .map(row => ({ ...row, sourceId: row.id, id: crypto.randomUUID(), memoId: id }));
      const body = globalThis.MemoNexusAttachmentUtils.remapImportedAttachmentReferences(selected.body, assets);
      state.collections.push({ id: collectionId, name: "第18次の救済原稿", parentId: null, sortOrder: 0, createdAt: now, updatedAt: now });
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
      const receiptKey = rescueReceiptKey(plan.operationId);
      const receipt = await update(({ tx, table, evidence, meta, source, active, archive: currentBaseline, storedReceipt }) => {
        if (storedReceipt) return storedReceipt;
        if (meta?.phase !== "active" || !same(meta.binding, binding) || !sourceMatches(source, sourceIdentity(status.source)) ||
            !sourceMatches(active, sourceIdentity(status.active))) hold("確認後に旧領域または現在の正本が変わりました。");
        if (currentBaseline?.digest !== binding.archiveSha256 || currentBaseline.fingerprint !== binding.candidateFingerprint ||
            !equalBytes(currentBaseline.bytes, baseline.bytes)) hold("確認後に基準原本が変わりました。");
        putArchive(evidence, "rescue-source:" + id, archive);
        const nextActive = { ...active, state: packed.state, version: active.version + 1, fingerprint: packed.fingerprint };
        table.put(nextActive, "active");
        putArchive(evidence, revisionKey(nextActive), packed);
        const next = { id, operationId: plan.operationId, ticket: binding.ticket, sourceNoteId: selected.id,
          sourceRevision: plan.sourceRevision, source: sourceIdentity(source), active: sourceIdentity(active),
          sourceFingerprint: plan.sourceFingerprint, activeFingerprint: plan.activeFingerprint, activeRevision: plan.activeRevision,
          baselineSha256: binding.archiveSha256, sourceArchiveFingerprint: archive.fingerprint,
          rescued: sourceIdentity(nextActive), archiveSha256: archive.digest, committedAt: Date.now() };
        const saved = table.add(next, receiptKey);
        table.put(plan.operationId, "latest-rescue-operation");
        if (fault === "before-commit") saved.addEventListener("success", () => tx.abort());
        return next;
      }, { archiveKey: binding.archiveKey, receiptKey });
      if (fault === "after-commit") throw new Error("SAVE_UNKNOWN: 救済の確定後に応答がありません。受領票を確認してください。");
      const readBack = await readRescueReceipt(plan.operationId).catch(() => null);
      if (!readBack || !same(receipt, readBack)) throw new Error("SAVE_UNKNOWN: 救済の受領票を確認してください。");
      return receipt;
    },
    readArchive,
  });
}
