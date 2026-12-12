import { decode, emptyState, encode, same, sha, stores } from "./archive.js";
import { advanceEditorTransfer, exportActive, mergeProtected, openWorkspace, readVerifiedEditorTransfer,
  verifyEditorTransferSource } from "./storage.js";

const plans = new WeakMap();
const allStores = [...stores, "local-config"];
const coverage = { stores: true, soleClient: true, draftsStable: true, settingsStable: true,
  externalSettled: false, ownerQuiescent: true };
const finish = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onabort = () => reject(transaction.error || new Error("試験DB操作を中止しました。"));
});
const result = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function context() {
  const trial = globalThis.MemoNexusDailyTrial;
  if (!trial?.enabled || trial.referenceVersion !== 1 || !navigator.locks || !indexedDB.databases)
    throw new Error("専用起動手順で日常利用試験版を開いてください。");
  return trial;
}

function exclusive(operation) {
  const trial = context();
  return globalThis.MemoNexusSnapshotLock.capture(async (locked) => {
    if (!locked) throw new Error("試験アプリの他のタブを閉じてからやり直してください。");
    return operation(trial, await trial.requireReference());
  });
}

async function openBank(name, create = false) {
  if (!context().validBank(name)) throw new Error("試験DB名が不正です。");
  const request = indexedDB.open(name, 8);
  request.onupgradeneeded = (event) => {
    if (create && event.oldVersion === 0) globalThis.MemoNexusInstallDatabaseStores(request.result);
    else request.transaction.abort();
  };
  return result(request);
}

async function snapshot(bank, { absentAllowed = false, side = false } = {}) {
  const state = emptyState();
  if ((await indexedDB.databases()).some(({ name }) => name === bank)) {
    const db = await openBank(bank);
    try {
      const tx = db.transaction(allStores, "readonly");
      const done = finish(tx);
      const reads = stores.map((name) => tx.objectStore(name).getAll());
      const meta = tx.objectStore("local-config").get(context().recoveryMetadataKey);
      const config = tx.objectStore("local-config").getAll();
      await done;
      if (bank !== context().initialName && !meta.result)
        throw new Error("試験DBの復旧原稿とテーマの保管記録がありません。");
      for (const [index, name] of stores.entries()) state[name] = reads[index].result;
      state.attachments = state.attachments.map(globalThis.MemoNexusAttachmentStoragePreview.asBlob);
      state.drafts = meta.result?.value.drafts ?? [];
      state.theme = meta.result?.value.theme ?? null;
      // Source handles and save intents stay in the old bank. Stop if an external write is unresolved.
      const unresolved = config.result.some(({ key, value }) => key === "writeIntent" ||
        (key.startsWith("portableGeneration:") && value?.phase !== "committed") ||
        (key === "state" && (value?.pendingChanges || /unknown|writing|saving/i.test(value?.status))));
      if (side && unresolved) throw new Error("実フォルダーの保存結果を確認してから反映してください。");
    } finally {
      db.close();
    }
  } else if (!absentAllowed) throw new Error("試験DBが見つかりません。");
  if (side) {
    const raw = localStorage.getItem(context().draftKey(bank));
    if (raw !== null) {
      const draft = JSON.parse(raw);
      if (!state.drafts.some((entry) => same(entry, draft))) state.drafts.push(draft);
    }
    state.theme = localStorage.getItem("memo-nexus-theme") ?? state.theme;
  }
  const file = await encode(state, coverage, "daily-trial-state");
  return { state, file, digest: await sha(file) };
}

async function isolationSource() {
  const workspace = await openWorkspace();
  try {
    const file = await exportActive(workspace, true);
    const decoded = await decode(file);
    if (decoded.kind !== "complete") throw new Error("照合済みの完全隔離復旧を先に確定してください。");
    return { ...decoded, digest: await sha(file) };
  } finally {
    workspace.close();
  }
}

async function checkpoint(id, file) {
  const db = await openWorkspace();
  try {
    if (file) {
      const bytes = await file.arrayBuffer();
      const tx = db.transaction(["checkpoints", "control"], "readwrite");
      const done = finish(tx);
      tx.objectStore("checkpoints").add(bytes, id);
      tx.objectStore("control").put(true, context().stagingWitness);
      await done;
    }
    const read = await result(db.transaction("checkpoints").objectStore("checkpoints").get(id));
    if (!(read instanceof ArrayBuffer)) throw new Error("反映前退避を取得できません。");
    return new Blob([read]);
  } finally {
    db.close();
  }
}

async function verifiedCheckpoint(id, digest, file) {
  const stored = await checkpoint(id, file);
  if (await sha(stored) !== digest) throw new Error("反映前退避が一致しません。");
  await decode(stored);
  return stored;
}

async function stageBank(name, state) {
  const db = await openBank(name, true);
  try {
    const tx = db.transaction(allStores, "readwrite", { durability: "strict" });
    const done = finish(tx);
    try {
      for (const store of stores) for (const row of state[store]) tx.objectStore(store).add(row);
      tx.objectStore("local-config").add({ key: context().recoveryMetadataKey, value: { drafts: state.drafts, theme: state.theme } });
    } catch (error) {
      tx.abort();
      await done.catch(() => {});
      throw error;
    }
    await done;
  } finally {
    db.close();
  }
}

const readPrior = (pointer, trial) => snapshot(pointer.bank, { absentAllowed: pointer.bank === trial.initialName, side: true });

// Advance the IndexedDB record before publishing the same value to localStorage.
// An interruption between writes leaves a detectable mismatch at both entry points.
async function publishReference(trial, expected, next) {
  const generation = expected.generation === null ? 0 : expected.generation + 1;
  if (!Number.isSafeInteger(generation)) throw new Error("試験DBの切替世代が上限です。");
  const pointer = { ...next, generation };
  const raw = JSON.stringify(pointer);
  const db = await openWorkspace();
  try {
    const tx = db.transaction("control", "readwrite", { durability: "strict" });
    const done = finish(tx);
    const control = tx.objectStore("control");
    const read = control.get(trial.switchHead);
    read.onsuccess = () => {
      const head = read.result;
      const unchanged = expected.generation === null ? head === undefined
        : head?.generation === expected.generation && head?.raw === expected.raw;
      if (unchanged && localStorage.getItem(trial.pointerKey) === expected.raw)
        control.put({ generation, raw }, trial.switchHead);
      else tx.abort();
    };
    await done;
  } finally {
    db.close();
  }
  if (localStorage.getItem(trial.pointerKey) !== expected.raw)
    throw new Error("SAVE_UNKNOWN: 試験DBの切替記録が変わりました。");
  localStorage.setItem(trial.pointerKey, raw);
  return { pointer, generation, raw };
}

export function prepareTrial() {
  return exclusive(async (trial, reference) => {
    const { pointer } = reference;
    if (reference.transfer) throw new Error("この保存領域は保護移行専用です。移行の操作を選んでください。");
    if (pointer.pending) throw new Error("SAVE_UNKNOWN: 先の反映結果を確認してください。");
    const source = await isolationSource();
    const prior = await readPrior(pointer, trial);
    const merged = await mergeProtected(prior.state, source.state);
    const digest = await sha(await encode(merged, coverage, "daily-trial-state"));
    const id = "daily-trial-" + crypto.randomUUID();
    // The genesis record must refer to an existing bank, even before the first editor launch.
    if (reference.generation === null && !reference.databases.some(({ name }) => name === pointer.bank)) {
      const initial = await openBank(pointer.bank, true);
      initial.close();
    }
    const base = reference.generation === null ? await publishReference(trial, reference, pointer) : reference;
    const copy = await verifiedCheckpoint(id, prior.digest, prior.file);
    const bank = "memo-nexus-daily-trial-" + crypto.randomUUID();
    await stageBank(bank, merged);
    if ((await snapshot(bank)).digest !== digest) throw new Error("試験DBの事前読戻しが一致しません。");
    const known = new Set(prior.state.notes.map(({ id }) => id));
    const plan = Object.freeze({ id, checkpoint: copy, checkpointSha256: prior.digest,
      generation: source.manifest.generation,
      counts: Object.fromEntries([...stores, "drafts"].map((name) => [name, [prior.state[name].length, merged[name].length]])),
      addedNotes: merged.notes.filter(({ id }) => !known.has(id)).slice(0, 12).map(({ title }) => title),
      theme: merged.theme,
    });
    plans.set(plan, { base, bank, digest, sourceDigest: source.digest });
    return plan;
  });
}

export function commitTrial(plan, approved) {
  const verified = plans.get(plan);
  if (!verified || approved !== true) throw new Error("現在の計画と明示的な承認が必要です。");
  plans.delete(plan);
  return exclusive(async (trial, reference) => {
    if (reference.transfer) throw new Error("この保存領域は保護移行専用です。");
    const { base, bank, digest, sourceDigest } = verified;
    const { pointer } = reference;
    if (reference.raw !== base.raw || (await readPrior(pointer, trial)).digest !== plan.checkpointSha256 ||
        (await isolationSource()).digest !== sourceDigest)
      throw new Error("復旧元または試験DBが変わりました。計画を作り直してください。");
    await verifiedCheckpoint(plan.id, plan.checkpointSha256);
    if ((await snapshot(bank)).digest !== digest) throw new Error("反映予定の試験DBが一致しません。");
    const pending = { previous: pointer.bank, previousPointer: pointer,
      checkpoint: plan.id, checkpointSha256: plan.checkpointSha256, digest };
    try {
      const published = await publishReference(trial, reference, { bank, pending });
      await confirmPointer(trial, published);
    } catch (error) {
      throw new Error("SAVE_UNKNOWN: 反映画面で結果を確認してください。照合できない場合は両方のDBと退避物を保持してください。", { cause: error });
    }
  });
}

async function confirmPointer(trial, reference) {
  const { bank, pending } = reference.pointer;
  if ((await snapshot(bank)).digest !== pending.digest)
    throw new Error("反映後の試験DBが一致しません。");
  await verifiedCheckpoint(pending.checkpoint, pending.checkpointSha256);
  await publishReference(trial, reference, { bank, previous: pending.previous, checkpoint: pending.checkpoint });
}

export function resolveTrial(restorePrevious) {
  return exclusive(async (trial, reference) => {
    if (reference.transfer) throw new Error("保護移行の確定済みデータは旧領域へ戻せません。");
    const { pointer } = reference;
    const pending = pointer.pending;
    if (!pending) throw new Error("確認待ちの反映はありません。");
    if (!restorePrevious) return confirmPointer(trial, reference);
    await verifiedCheckpoint(pending.checkpoint, pending.checkpointSha256);
    const previous = pending.previousPointer;
    if (previous?.bank !== pending.previous || (await readPrior(previous, trial)).digest !== pending.checkpointSha256)
      throw new Error("旧DBと退避物が一致しません。両方の試験DBを保持しました。");
    await publishReference(trial, reference, previous);
  });
}

export function prepareTransferredEditor() {
  return exclusive(async (_trial, { transfer }) => {
    if (!["isolated", "staging", "prepared"].includes(transfer?.phase))
      throw new Error("今回の隔離世代を移行先で確定してください。");
    const workspace = await openWorkspace();
    try {
      const source = await readVerifiedEditorTransfer(workspace, transfer);
      const digest = await sha(await encode(source.state, coverage, "daily-trial-state"));
      if (transfer.phase === "prepared" && (await snapshot(transfer.bank)).digest === digest &&
          transfer.bankDigest === digest) return transfer;
      const bank = "memo-nexus-daily-trial-" + crypto.randomUUID();
      const staging = { ...transfer, phase: "staging", bank, bankDigest: digest };
      await advanceEditorTransfer(workspace, source, staging);
      await stageBank(bank, source.state);
      if ((await snapshot(bank)).digest !== digest)
        throw new Error("通常編集候補の全件照合が一致しません。");
      const prepared = { ...staging, phase: "prepared", recheckTicket: crypto.randomUUID() };
      await advanceEditorTransfer(workspace, { ...source, transfer: staging }, prepared);
      return prepared;
    } finally {
      workspace.close();
    }
  });
}

export function commitTransferredEditor(prepared, checkFile, checkDigest, approved) {
  if (!prepared || approved !== true)
    throw new Error("移行元の静止と切替の明示承認が必要です。");
  return exclusive(async (_trial, { transfer }) => {
    if (transfer?.phase !== "prepared" || !same(transfer, prepared))
      throw new Error("切替予定の受付番号または世代が変わりました。");
    const workspace = await openWorkspace();
    try {
      const source = await readVerifiedEditorTransfer(workspace, transfer);
      let sourceCheck;
      try {
        sourceCheck = await verifyEditorTransferSource(source.original, checkFile, checkDigest, transfer);
      } catch (error) {
        if (error.code !== "source-changed") throw error;
        const evidence = await checkFile.arrayBuffer();
        if (await sha(evidence) !== error.sourceCheckSha256) throw new Error("再取得内容を読み直してください。");
        await advanceEditorTransfer(workspace, source, { ...transfer, phase: "held",
          sourceCheckGeneration: error.sourceCheckGeneration, sourceCheckSha256: error.sourceCheckSha256,
          sourceCheckKey: "protected-source-change:" + transfer.ticket }, evidence);
        throw error;
      }
      const candidate = await snapshot(transfer.bank);
      if (candidate.digest !== transfer.bankDigest ||
          candidate.digest !== await sha(await encode(source.state, coverage, "daily-trial-state")))
        throw new Error("通常編集候補の全件照合が一致しません。");
      const sourceCheckBytes = await checkFile.arrayBuffer();
      if (await sha(sourceCheckBytes) !== sourceCheck.sourceCheckSha256)
        throw new Error("移行元の再取得ファイルが変わりました。");
      const active = { ...transfer, ...sourceCheck, phase: "active", generation: 1, theme: candidate.state.theme,
        sourceCheckKey: "protected-source-check:" + transfer.ticket };
      await advanceEditorTransfer(workspace, source, active, sourceCheckBytes);
      const confirmed = await context().requireReference();
      if (!same(confirmed.transfer, active))
        throw new Error("SAVE_UNKNOWN: 切替結果を読み戻せません。移行候補を保持してください。");
      return active;
    } finally {
      workspace.close();
    }
  });
}
