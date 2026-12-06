/* Immutable portable snapshots. The editable Markdown sync keeps its own binding and intent. */
(function (scope) {
  "use strict";
  const prefix = "portableGeneration:";
  const counter = "portableGenerationSequence";
  const marker = "complete.json";
  const descriptor = "inventory.json";
  const encoder = new TextEncoder();

  async function sha(blob) {
    const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function metadata(file) {
    return { size: file.size, sha256: file.sha256 };
  }

  async function buildPlan(files, maxZipBytes) {
    if (!Array.isArray(files) || !files.length || files.length > 65535) throw new Error("収録件数を確認できません。");
    const rows = [];
    const names = new Set();
    let zipBytes = 22;
    for (const file of files) {
      const name = file.name;
      if (typeof name !== "string" || name.includes("\\") || name.includes(":") ||
          name.split("/").some(part => !part || part === "." || part === "..") ||
          names.has(name.toLowerCase()) || file.content == null) throw new Error("収録ファイルの識別に失敗しました。");
      names.add(name.toLowerCase());
      const length = encoder.encode(name).length;
      if (length > 65535) throw new Error("収録パスが長すぎます。");
      const blob = file.content instanceof Blob ? file.content : new Blob([file.content]);
      zipBytes += blob.size + 76 + 2 * length;
      if (zipBytes > maxZipBytes) throw new Error("既存の移植ZIP復元で扱えるサイズを超えています。");
      rows.push({ name, file: "part-" + String(rows.length + 1).padStart(5, "0") + ".bin",
        size: blob.size, sha256: await sha(blob), blob });
    }
    return rows;
  }

  // Requests are queued together. Reserve and phase transitions use CAS inside the same transaction.
  function transaction(db, storeName, mode, requests, finish) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const result = {};
      let remaining = requests.length, value, failure;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(failure || tx.error || new Error("保存意図を記録できませんでした。"));
      for (const [key, requestFn] of requests) {
        const request = requestFn(store);
        request.onsuccess = () => {
          result[key] = request.result;
          if (--remaining) return;
          try { value = finish(result, store); } catch (error) { failure = error; tx.abort(); }
        };
      }
    });
  }

  function get(key) { return [key, store => store.get(key)]; }
  function context(db, storeName) {
    return transaction(db, storeName, "readonly", [get(counter), get("directoryTargets"), get("directoryHandle"),
      get("writeIntent"), get("state"), ["all", store => store.getAll(IDBKeyRange.bound(prefix, prefix + "\uffff"))]], data => {
      const registry = data.directoryTargets?.value;
      if (registry && (!Array.isArray(registry.folders) || !registry.epoch ||
          registry.folders.some(folder => !folder?.handle))) throw new Error("旧保存先の一覧を確認できません。");
      const prior = data.all.map(entry => entry.value);
      const handles = (registry?.folders || []).map(folder => folder.handle);
      if (data.directoryHandle?.value) handles.push(data.directoryHandle.value);
      if (!handles.length && (data.writeIntent || data.state?.value?.status === "save-unknown")) {
        throw new Error("保存結果不明の旧フォルダーを特定できません。書込みを停止しました。");
      }
      const seq = data[counter]?.value ?? 0;
      if (!Number.isSafeInteger(seq) || seq < 0 || seq !== prior.length) throw new Error("世代台帳に欠落があります。");
      if (data.directoryHandle?.value && !registry?.activeId) throw new Error("旧保存先の登録IDを確認できません。");
      return { seq, epoch: registry?.epoch ?? null, activeId:registry?.activeId, handles, prior };
    });
  }

  async function separate(handle, all) {
    if (handle?.kind !== "directory" || typeof handle.resolve !== "function") throw new Error("フォルダー間の関係を照合できません。");
    for (const other of all) {
      if (other?.kind !== "directory" || typeof other.resolve !== "function" ||
          await handle.isSameEntry(other) || await handle.resolve(other) !== null ||
          await other.resolve(handle) !== null) throw new Error("旧保存先、既存世代、またはその親子フォルダーには保存できません。");
    }
    for await (const _name of handle.keys()) throw new Error("新規の空フォルダーを選んでください。");
  }

  function reserve(db, storeName, previous, entry) {
    return transaction(db, storeName, "readwrite", [get(counter), get("directoryTargets"), get("settings")], (data, store) => {
      if ((data[counter]?.value ?? 0) !== previous.seq || (data.directoryTargets?.value?.epoch ?? null) !== previous.epoch) {
        throw new Error("フォルダー登録が変わりました。保存を中止しました。");
      }
      store.put({ key: counter, value: entry.sequence });
      store.add({ key: prefix + entry.id, value: entry });
      if (previous.activeId) {
        store.put({ key:"generationReadOnly:" + previous.activeId, value:true });
        store.put({ key:"settings", value:{ ...data.settings?.value, enabled:false } });
      }
    });
  }

  function phase(db, storeName, entry, from, to) {
    const key = prefix + entry.id;
    return transaction(db, storeName, "readwrite", [get(key),get("directoryTargets")], (data, store) => {
      const old = data[key]?.value;
      if (old?.phase !== from || old.sequence !== entry.sequence || old.inventoryHash !== entry.inventoryHash ||
          (data.directoryTargets?.value?.epoch ?? null) !== entry.sourceEpoch) {
        throw new Error("保存意図が変わりました。");
      }
      store.put({ key, value: { ...old, phase: to } });
    });
  }

  async function writeNew(directory, name, blob) {
    try {
      await directory.getFileHandle(name);
      throw new Error("保存先に同名ファイルが出現しました。");
    } catch (error) { if (error.name !== "NotFoundError") throw error; }
    const file = await directory.getFileHandle(name, {create: true});
    if ((await file.getFile()).size !== 0) throw new Error("保存先の外部変更を検出しました。");
    const out = await file.createWritable();
    try { await out.write(blob); await out.close(); }
    catch (error) { try { await out.abort(); } catch {} throw error; }
  }

  function layout(entry) {
    const catalog = new Blob([JSON.stringify({ version: 1, purpose: "portable", sequence: entry.sequence,
      generation: entry.id, files: entry.files })]);
    const seal = new Blob([JSON.stringify({ version: 1, generation: entry.id, sequence: entry.sequence,
      count: entry.files.length, inventorySha256: entry.inventoryHash })]);
    return { catalog, seal };
  }

  async function inspect(directory, entry, includeMarker, collectFiles = false) {
    const expected = new Map(entry.files.map(row => [row.file, row]));
    const {catalog, seal} = layout(entry);
    expected.set(descriptor, {size:catalog.size, sha256:entry.inventoryHash});
    if (includeMarker) expected.set(marker, {size:seal.size, sha256:await sha(seal)});
    let matched = 0;
    const files = [];
    for await (const [name, handle] of directory.entries()) {
      const row = expected.get(name);
      if (!row || handle.kind !== "file") return { status: "external-change" };
      const file = await handle.getFile();
      if (file.size !== row.size) return { status: entry.phase === "committed" ? "external-change" : "partial-or-changed" };
      // Keep exactly the bytes that were hashed when offering them to the ZIP writer.
      const immutable = new Blob([await file.arrayBuffer()]);
      if (await sha(immutable) !== row.sha256) return { status: entry.phase === "committed" ? "external-change" : "partial-or-changed" };
      if (row.name && collectFiles) files.push({ name: row.name, content: immutable });
      matched++;
    }
    if (matched !== expected.size) return {status:entry.phase === "committed" ? "external-change" : "partial"};
    files.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return {status:"matched", files};
  }

  async function verify(root, entry, collectFiles = false) {
    if (!entry || !await root.isSameEntry(entry.handle)) return {status:"unknown"};
    let dir;
    for await (const [name, handle] of root.entries()) {
      if (name !== entry.directory || handle.kind !== "directory" || dir) return {status:"external-change"};
      dir = handle;
    }
    if (!dir) return {status:entry.phase === "intended" ? "unwritten" : entry.phase === "committed" ? "external-change" : "unknown"};
    const result = await inspect(dir, entry, true, collectFiles && entry.phase === "committed");
    if (result.status !== "matched") return result;
    return entry.phase === "committed" ? {status:"completed", files:result.files, sequence:entry.sequence} : {status:"unconfirmed"};
  }

  async function save(db, storeName, handle, files, maxZipBytes) {
    const previous = await context(db, storeName);
    const others = [...previous.handles, ...previous.prior.map(row => row.handle)];
    await separate(handle, others);
    const rows = await buildPlan(files, maxZipBytes);
    const id = crypto.randomUUID(), sequence = previous.seq + 1;
    if (!Number.isSafeInteger(sequence)) throw new Error("世代番号の上限です。");
    const entry = {id, sequence, sourceEpoch:previous.epoch, phase:"intended", directory:"memo-generation-" + sequence + "-" + id,
      handle, files:rows.map(row => ({ name:row.name, file:row.file, ...metadata(row) }))};
    entry.inventoryHash = await sha(layout(entry).catalog);
    await reserve(db, storeName, previous, entry);
    await separate(handle, others);
    await phase(db, storeName, entry, "intended","writing");
    const directory = await handle.getDirectoryHandle(entry.directory,{create:true});
    for await (const _name of directory.keys()) throw new Error("世代の保存先が空ではありません。");
    const {catalog, seal} = layout(entry);
    for (const row of rows) await writeNew(directory, row.file, row.blob);
    await writeNew(directory, descriptor, catalog);
    if ((await inspect(directory, entry, false)).status !== "matched") throw new Error("確定前の読戻しが一致しません。");
    await writeNew(directory, marker, seal);
    if ((await verify(handle, {...entry,phase:"writing"})).status !== "unconfirmed") throw new Error("完了目録の読戻しが一致しません。");
    await phase(db, storeName, entry, "writing","committed");
    return sequence;
  }

  async function verifySelected(db, storeName, handle) {
    const entries = await transaction(db, storeName, "readonly",
      [["all", store => store.getAll(IDBKeyRange.bound(prefix,prefix+"\uffff"))]], data => data.all.map(row => row.value));
    for (const entry of entries) {
      if (await handle.isSameEntry(entry.handle)) return verify(handle,entry,true);
    }
    const state = await context(db, storeName);
    for (const old of state.handles) {
      if (await handle.isSameEntry(old)) return {status:"legacy-unknown"};
    }
    return {status:"unknown"};
  }
  const api = {save, verifySelected, buildPlan, layout, inspect, verify, separate};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (scope) scope.MemoNexusLocalGeneration = api;
})(typeof window !== "undefined" ? window : globalThis);
