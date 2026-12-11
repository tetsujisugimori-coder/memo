import "../attachment-storage-preview.js";
import "../draft-mirror-scheduler.js";
import { decode, draftAssetsAvailable, limit, safeData, sha, stores, validate } from "./archive.js";

export const rescueStores = [...stores, "drafts"];
const trial = globalThis.MemoNexusDailyTrial;
const configStore = "local-config";
const maxRows = 20000;

function trialContext() {
  if (!trial?.enabled || !indexedDB.databases)
    throw new Error("専用試験版のURLとDB列挙に対応するブラウザーが必要です。");
  return trial;
}

async function openListed(entry) {
  return new Promise((resolve, reject) => {
    // Pin the enumeration version. If the DB disappears, abort its create transaction.
    const request = indexedDB.open(entry.name, entry.version);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => reject(request.error);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("DBを使用中のタブを閉じてから読み直してください。"));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

async function readListed(entry, wanted, read) {
  const db = await openListed(entry);
  try {
    const names = wanted.filter((name) => db.objectStoreNames.contains(name));
    if (!names.length) return { names };
    const tx = db.transaction(names, "readonly");
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error("読取りを中止しました。"));
    });
    try {
      const result = read(tx, names);
      await done;
      return { names, result };
    } catch (error) {
      await done.catch(() => {});
      throw error;
    }
  } finally {
    db.close();
  }
}

function readSide(key) {
  try {
    return { ok: true, value: localStorage.getItem(key) };
  } catch {
    return { ok: false, value: null };
  }
}

function readDraftMirrors(key) {
  try {
    return { ok: true, entries: globalThis.MemoNexusDraftMirror.readDraftMirrors(localStorage, key) };
  } catch {
    return { ok: false, entries: [] };
  }
}

function reference(raw) {
  try {
    const pointer = JSON.parse(raw);
    if (!trial.validBank(pointer?.bank) || !Number.isSafeInteger(pointer.generation) || pointer.generation < 0)
      return null;
    return {
      bank: pointer.bank, generation: pointer.generation, pending: Boolean(pointer.pending),
      previous: [pointer.pending?.previous, pointer.previous].find(trial.validBank) ?? null,
    };
  } catch {
    return null;
  }
}

export async function inventory() {
  trialContext();
  const databases = await indexedDB.databases();
  const archive = databases.find(({ name }) => name === trial.isolationName);
  const side = readSide(trial.pointerKey);
  const raw = side.value;
  const local = reference(raw);
  let head, checkpoints, isolationGenerations;
  let controlReadable = false;
  const issues = [];
  if (!side.ok) issues.push("ブラウザーの切替記録を読み取れません。");
  if (archive) {
    try {
      const { result } = await readListed(archive, ["control", "checkpoints", "generations"], (tx, names) => ({
        head: names.includes("control") ? tx.objectStore("control").get(trial.switchHead) : null,
        checkpoints: names.includes("checkpoints") ? tx.objectStore("checkpoints").getAllKeys(undefined, maxRows + 1) : null,
        generations: names.includes("generations") ? tx.objectStore("generations").count() : null,
      }));
      controlReadable = !!result?.head && !!result?.checkpoints;
      head = result?.head?.result;
      checkpoints = result?.checkpoints?.result;
      isolationGenerations = result?.generations?.result;
      if (checkpoints?.length > maxRows) {
        checkpoints = checkpoints.slice(0, maxRows);
        issues.push("退避目録は先頭20,000件です。");
      }
      if (!result?.head || !result?.checkpoints || !result?.generations)
        issues.push("隔離復旧DBに未確認の領域があります。");
    } catch {
      issues.push("隔離復旧の履歴を読み取れませんでした。");
    }
  }
  const internal = reference(head?.raw);
  const after = readSide(trial.pointerKey);
  const sameReference = controlReadable && side.ok && after.ok && !!local && !!internal && head.generation === local.generation && raw === head.raw
    && after.value === raw
    && databases.some(({ name }) => name === local.bank);
  if (!sameReference && (raw !== null || head !== undefined || databases.some(({ name }) => trial.validBank(name))))
    issues.push("切替先の正本は未確定です。各候補の内容を照合してください。");
  const bankReferences = [local, internal].filter(Boolean);
  const banks = databases.map(({ name, version }) => {
    const supported = trial.validBank(name);
    const hints = bankReferences.filter((item) => item.bank === name);
    const classification = name === trial.isolationName ? "隔離復旧DB"
      : !supported ? "用途未確認・内容取得対象外"
      : hints.length ? "切替先候補"
      : bankReferences.some((item) => item.previous === name) || name === trial.initialName ? "旧または初期候補"
      : "試験DB・用途未確認";
    return { name, version, supported, classification, generations: [...new Set(hints.map((item) => item.generation))] };
  });
  const cacheNames = await globalThis.caches?.keys().catch(() => null) ?? null;
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  return {
    checkedAt: new Date().toISOString(), banks, local, internal, sameReference, archive,
    finalized: sameReference && !local.pending ? { ...local, sha256: await sha(new TextEncoder().encode(raw)) } : null,
    checkpoints: checkpoints?.filter((key) => typeof key === "string") ?? null,
    isolationGenerations: isolationGenerations ?? null, cacheNames,
    originUsage: estimate?.usage ?? null, issues,
  };
}

function appendStoreRows(tx, names, output, issues) {
  let count = 0;
  let size = 0;
  let capped = false;
  for (const name of names.filter((value) => stores.includes(value))) {
    const request = tx.objectStore(name).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || capped) return;
      let row;
      let bytes = 0;
      if (++count > maxRows) {
        issues.push("DBの読取り上限20,000件に達しました。");
        capped = true;
        return;
      }
      try {
        if (name === "attachments") {
          const { blob, ...meta } = globalThis.MemoNexusAttachmentStoragePreview.asBlob(cursor.value);
          if (!(blob instanceof Blob) || (meta.size != null && meta.size !== blob.size))
            throw new Error("添付本体またはサイズを確認できません。");
          row = { ...safeData(meta), blob };
          bytes = blob.size + Object.values(meta).length;
        } else {
          row = safeData(cursor.value);
        }
        size += bytes + JSON.stringify(row).length * 2;
        if (size > limit) {
          issues.push("DBの読取り上限64 MiBに達しました。");
          capped = true;
          return;
        }
        output[name].push(row);
      } catch {
        if (!issues.includes(name + " に出力できない行があります。"))
          issues.push(name + " に出力できない行があります。");
      }
      cursor.continue();
    };
  }
}

function folderConnection(result) {
  if (!result?.registry || !result?.legacy) return "unknown";
  const { registry, legacy } = result;
  if (registry.result === undefined) {
    if (legacy.result === undefined) return "unrecorded";
    return legacy.result?.value?.kind === "directory" ? "recorded-unverified" : "unknown";
  }
  const value = registry.result?.value;
  if (!Array.isArray(value?.folders) || !value.epoch) return "unknown";
  if (value.activeId === null) return "unrecorded";
  if (typeof value.activeId !== "string" || !value.activeId) return "unknown";
  const active = value.folders.filter((folder) => folder?.id === value.activeId);
  return active.length === 1 && active[0].handle?.kind === "directory" ? "recorded-unverified" : "unknown";
}

export async function inspectBank(name) {
  trialContext();
  if (!trial.validBank(name)) throw new Error("対応する試験DBを選んでください。");
  return globalThis.MemoNexusSnapshotLock.capture(async (locked) => {
    const entry = (await indexedDB.databases()).find((item) => item.name === name);
    if (!entry) throw new Error("選択したDBが見つかりません。");
    const before = await inventory();
    const draftBefore = readDraftMirrors(trial.draftKey(name));
    const state = Object.fromEntries(rescueStores.map((value) => [value, []]));
    const issues = [];
    if (!locked) issues.push("試験版の他のタブを閉じた状態を確認できません。");
    if (entry.version !== 8) issues.push("既知の形式8と異なります。対応項目のみを読みました。");
    const { names, result } = await readListed(entry, [...stores, configStore], (tx, found) => {
      appendStoreRows(tx, found, state, issues);
      const config = found.includes(configStore) ? tx.objectStore(configStore) : null;
      return { retained: config?.get(trial.recoveryMetadataKey), registry: config?.get("directoryTargets"),
        legacy: config?.get("directoryHandle") };
    });
    for (const store of [...stores, configStore])
      if (!names.includes(store)) issues.push(store + " の領域がありません。");
    const retained = result?.retained?.result?.value;
    const theme = retained?.theme ?? null;
    let draftBytes = 0;
    const addDraft = (draft) => {
      try {
        const row = safeData(draft);
        if (typeof row?.id !== "string" || typeof row.title !== "string" || typeof row.body !== "string")
          throw new Error();
        const json = JSON.stringify(row);
        if (state.drafts.length >= maxRows || draftBytes + json.length * 2 > limit) throw new Error();
        if (state.drafts.some((saved) => JSON.stringify(saved) === json)) return;
        state.drafts.push(row);
        draftBytes += json.length * 2;
      } catch {
        if (!issues.includes("退避原稿の一部を確認できません。")) issues.push("退避原稿の一部を確認できません。");
      }
    };
    if (Array.isArray(retained?.drafts)) retained.drafts.forEach(addDraft);
    else if (name !== trial.initialName || retained !== undefined) issues.push("DB内の退避原稿を確認できません。");
    for (const [, value] of draftBefore.entries) {
      try { addDraft(JSON.parse(value)); }
      catch { issues.push("未保存原稿の形式を確認できません。"); }
    }
    const draftAfter = readDraftMirrors(trial.draftKey(name));
    if (!draftBefore.ok || !draftAfter.ok) issues.push("ブラウザーの未保存原稿の領域を読み取れません。");
    else if (JSON.stringify(draftBefore.entries) !== JSON.stringify(draftAfter.entries))
      issues.push("照合中に未保存原稿が更新されました。");
    try {
      validate({ ...state, theme });
      if (!draftAssetsAvailable(state)) issues.push("未保存または競合原稿が参照する添付に欠落があります。");
    }
    catch (error) { issues.push("構造照合：" + error.message); }
    const encoded = [];
    let unreadable = 0;
    for (const row of state.attachments) {
      const { blob, ...meta } = row;
      try {
        const data = await blob.arrayBuffer();
        if (data.byteLength !== blob.size) throw new Error("添付サイズが一致しません。");
        encoded.push({ ...meta, size: data.byteLength, sha256: await sha(data), blobType: blob.type,
          blob: new Blob([data], { type: blob.type }) });
      } catch {
        unreadable++;
        if (unreadable <= 20) issues.push("原バイトを取得できない添付 " + String(meta.id).slice(0, 120));
      }
    }
    if (unreadable > 20) issues.push("原バイトを取得できない添付は合計 " + unreadable + " 件です。");
    state.attachments = encoded;
    const history = await inventory();
    const bank = history.banks.find((candidate) => candidate.name === name && candidate.version === entry.version);
    if (!bank) issues.push("照合中にDBの構成が変化しました。");
    const checkedContent = { ...state, theme, attachments: encoded.map(({ blob, ...row }) => row) };
    const contentSha256 = issues.length ? null : await sha(new TextEncoder().encode(JSON.stringify(safeData(checkedContent))));
    const sourceReference = history.finalized?.bank === name && before.finalized?.sha256 === history.finalized.sha256
      ? history.finalized : null;
    return { source: bank ?? entry, sourceReference, contentSha256, state, checkedAt: new Date().toISOString(),
      completeness: issues.length ? "partial" : "supported-db-contents",
      folderConnection: folderConnection(result),
      externalStatus: "unknown", issues };
  });
}

export async function inspectCheckpoint(id) {
  const { archive, checkpoints } = await inventory();
  if (!archive || !checkpoints?.includes(id)) throw new Error("退避の所在を確認できません。");
  const { result } = await readListed(archive, ["checkpoints"], (tx) => tx.objectStore("checkpoints").get(id));
  const bytes = result?.result;
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > limit + 4 * 1024 * 1024)
    throw new Error("退避バイトが欠損しているか、表示上限を超えました。");
  let decoded;
  try { decoded = await decode(new Blob([bytes])); } catch { /* Keep unverified originals available. */ }
  return { id, bytes, size: bytes.byteLength, sha256: await sha(bytes),
    structure: decoded?.kind ?? "unverified" };
}

function rowIdentity(store, row) {
  return store === "note-tombstones" ? row.noteId : store === "drafts" ? JSON.stringify(row) : row.id;
}

export function compareBanks(left, right) {
  return rescueStores.map((store) => {
    const [a, b] = [left, right].map(({ state }) => new Map(state[store].map((row) => {
      const { blob, ...data } = row;
      return [rowIdentity(store, row), JSON.stringify(data)];
    })));
    return { store, onlyLeft: [...a.keys()].filter((id) => !b.has(id)).length,
      onlyRight: [...b.keys()].filter((id) => !a.has(id)).length,
      changed: [...a].filter(([id, row]) => b.has(id) && b.get(id) !== row).length };
  });
}

function asBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportRescue(snapshot, noteId) {
  const state = snapshot.state;
  const selected = arguments.length === 2;
  if (selected && (typeof noteId !== "string" || !noteId || !state.notes.some((row) => row.id === noteId)))
    throw new Error("選択したメモのIDを確認できません。");
  const notes = selected ? state.notes.filter((row) => row.id === noteId) : state.notes;
  const attachments = selected ? state.attachments.filter((row) => row.memoId === noteId) : state.attachments;
  const collections = new Map(state.collections.map((row) => [row.id, row]));
  const relatedCollections = new Set();
  for (const note of notes) {
    let collectionId = note.collectionId;
    while (collections.has(collectionId) && !relatedCollections.has(collectionId)) {
      relatedCollections.add(collectionId);
      collectionId = collections.get(collectionId).parentId;
    }
  }
  const tagIds = new Set(notes.flatMap((note) => note.tags ?? []));
  const attachmentRows = [];
  for (const row of attachments) {
    const { blob, ...meta } = row;
    attachmentRows.push({ ...meta, encoding: "base64", data: await asBase64(blob) });
  }
  return new Blob([JSON.stringify({
    format: "memo-nexus-emergency-extract-v1", restoreAllowed: false,
    scope: selected ? "selected-note" : snapshot.completeness,
    source: snapshot.source, sourceReference: snapshot.sourceReference, checkedAt: snapshot.checkedAt,
    issues: snapshot.issues, contentSha256: selected ? null : snapshot.contentSha256, externalStatus: "unknown",
    records: {
      ...state, notes, attachments: attachmentRows,
      collections: selected ? state.collections.filter((row) => relatedCollections.has(row.id)) : state.collections,
      tags: selected ? state.tags.filter((row) => tagIds.has(row.id)) : state.tags,
      drafts: selected ? state.drafts.filter((row) => row.id === noteId) : state.drafts,
      "note-conflicts": selected ? state["note-conflicts"].filter((row) => row.noteId === noteId) : state["note-conflicts"],
      "note-tombstones": selected ? state["note-tombstones"].filter((row) => row.noteId === noteId)
        : state["note-tombstones"],
    },
  })], { type: "application/json" });
}
