(function initBackupBundleUtils(globalScope) {
  "use strict";

  const BACKUP_FORMAT = "memo-nexus-backup";
  const BACKUP_VERSION = 6;
  const { extractAttachmentReferenceIds } = typeof module !== "undefined" && module.exports
    ? require("./attachment-utils.js") : globalScope.MemoNexusAttachmentUtils;
  // 旧ZIPは変更せず、読み込み時にメモリ上で段階的に移行する。
  const MIGRATIONS = Object.freeze({
    1: (payload) => ({ ...payload, tags: Array.isArray(payload.tags) ? payload.tags : [], tagsFilePresent: Boolean(payload.tagsFilePresent) }),
    2: (payload) => payload,
    // Comparison adds optional Markdown markers, not new stores or data migration.
    3: (payload) => payload,
    // Diagram metadata requires a reader that preserves Geometry version 2.
    4: (payload) => payload,
    // Figure Source references require a reader that preserves metadata version 2.
    5: (payload) => payload
  });
  const IMAGE_MIME_BY_EXTENSION = Object.freeze({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" });

  function asText(entry) {
    return new TextDecoder("utf-8", { fatal: true }).decode(entry.data);
  }

  function entryMap(entries) {
    return new Map((entries || []).map((entry) => [String(entry.name), entry]));
  }

  function parseManifest(entries) {
    const manifestEntry = entryMap(entries).get("manifest.json");
    if (!manifestEntry) return null;
    let manifest;
    try { manifest = JSON.parse(asText(manifestEntry)); }
    catch (_) { throw new Error("バックアップのmanifest.jsonが壊れています"); }
    if (manifest?.format !== BACKUP_FORMAT) throw new Error("Memo-Nexusバックアップ形式ではありません");
    if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new Error("バックアップのバージョンが不正です");
    if (manifest.version > BACKUP_VERSION) throw new Error("このバックアップは新しいMemo-Nexus形式です。より新しいアプリで開いてください");
    if (!manifest.exportedAt || Number.isNaN(Date.parse(manifest.exportedAt))) throw new Error("バックアップの書き出し日時が不正です");
    return manifest;
  }

  function migrateBackup(manifest, payload) {
    let version = manifest.version;
    let current = { manifest: { ...manifest }, ...payload };
    while (version < BACKUP_VERSION) {
      const migrate = MIGRATIONS[version];
      if (typeof migrate !== "function") throw new Error("このバックアップ形式を移行できません");
      current = migrate(current);
      version += 1;
      current.manifest.version = version;
      current.manifest.formatVersion = version;
    }
    return current;
  }

  function isPortableBackup(entries) {
    const names = (entries || []).map(entry => String(entry.name).toLowerCase());
    if (names.includes("manifest.json")) return true;
    if (!names.includes("collections.json")) return false;
    return entries.some(entry => /^notes\/.+\.md$/i.test(entry.name)
      && /^---\r?\n(?:[^\r\n]*\r?\n)*?memoNexusId\s*:/.test(new TextDecoder().decode(entry.data.subarray(0, 2048))));
  }

  function readPortableSettings(settings) {
    const allowed = settings && typeof settings === "object" && !Array.isArray(settings)
      && Object.keys(settings).length === 2 && settings.version === 1
      && ["light", "dark"].includes(settings.theme);
    if (!allowed) throw new Error("未対応または不正な設定を含むZIPです");
    return { version: 1, theme: settings.theme };
  }

  function buildPortableBackupFiles({ manifest, settings, collections = [], tagDefinitions = [], notePlans = [], assetPlans = [], normalizeTagDefinitions } = {}) {
    if (typeof normalizeTagDefinitions !== "function") {
      throw new Error("タグ定義の正規化処理が指定されていないため、安全なバックアップを生成できません");
    }
    if (!manifest || manifest.format !== BACKUP_FORMAT || manifest.version !== BACKUP_VERSION) throw new Error("バックアップmanifestが不正です");
    const normalizedTags = normalizeTagDefinitions(tagDefinitions);
    const files = [
      { name: "manifest.json", content: `${JSON.stringify(manifest, null, 2)}\n`, updatedAt: manifest.exportedAt },
      { name: "collections.json", content: `${JSON.stringify(collections, null, 2)}\n`, updatedAt: manifest.exportedAt },
      { name: "tags.json", content: `${JSON.stringify(normalizedTags, null, 2)}\n`, updatedAt: manifest.exportedAt }
    ];
    if (settings !== undefined) {
      files.push({ name: "settings.json", content: JSON.stringify(readPortableSettings(settings)) + "\n", updatedAt: manifest.exportedAt });
    }
    notePlans.forEach((plan) => files.push({ name: `notes/${plan.fileName}`, content: plan.markdown, updatedAt: plan.updatedAt || manifest.exportedAt }));
    assetPlans.forEach((asset) => files.push({ name: `assets/${asset.fileName}`, content: asset.blob || asset.data, updatedAt: asset.updatedAt || manifest.exportedAt }));
    return files;
  }

  function safeCollection(item) {
    if (!item || !item.id || !item.name) return null;
    return { id: String(item.id), name: String(item.name), parentId: item.parentId == null ? null : String(item.parentId), sortOrder: Number(item.sortOrder || 0), isSystem: Boolean(item.isSystem), createdAt: item.createdAt || null, updatedAt: item.updatedAt || null };
  }

  function normalizeCollections(items, skipped) {
    const collections = (items || []).map(safeCollection).filter(Boolean);
    const ids = new Set(collections.map((item) => item.id));
    return collections.map((collection) => {
      if (collection.parentId && (!ids.has(collection.parentId) || collection.parentId === collection.id)) {
        skipped.push(`collections/${collection.id}（親コレクションを解除）`);
        return { ...collection, parentId: null };
      }
      return collection;
    });
  }

  function validateCollectionTree(collections) {
    const parents = new Map();
    const invalid = () => Object.assign(new Error("コレクションIDが重複、欠落、または親子関係が不正です"), { code: "COLLECTION_GRAPH_INVALID" });
    for (const row of collections) {
      if (typeof row?.id !== "string" || !row.id || parents.has(row.id)) throw invalid();
      parents.set(row.id, row.parentId ?? null);
    }
    const done = new Set();
    for (const id of parents.keys()) {
      const path = new Set();
      let cursor = id;
      while (cursor !== null && !done.has(cursor)) {
        if (!parents.has(cursor) || path.has(cursor)) throw invalid();
        path.add(cursor);
        cursor = parents.get(cursor);
      }
      for (const visited of path) done.add(visited);
    }
  }

  async function fileDigest(content) {
    const bytes = content instanceof Blob ? new Uint8Array(await content.arrayBuffer())
      : typeof content === "string" ? new TextEncoder().encode(content) : content;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return { size: bytes.byteLength, sha256: Array.from(digest, n => n.toString(16).padStart(2, "0")).join("") };
  }

  async function sealPortableFiles(files) {
    const header = files.find(file => file.name === "manifest.json");
    const manifest = JSON.parse(header.content);
    manifest.inventory = [];
    for (const file of files) {
      if (file !== header) manifest.inventory.push({ name: file.name, ...await fileDigest(file.content) });
    }
    header.content = JSON.stringify(manifest, null, 2) + "\n";
    return files;
  }

  async function verifyPortableFiles(entries) {
    const manifest = parseManifest(entries);
    if (!manifest || (!Object.hasOwn(manifest, "inventory") && manifest.coverage?.inventory !== "sha256")) return;
    const expected = manifest.inventory;
    const files = entryMap(entries);
    if (files.size !== entries.length || !Array.isArray(expected) || expected.length !== files.size - 1) throw new Error("ZIPのファイル目録が一致しません");
    files.delete("manifest.json");
    for (const row of expected) {
      const file = files.get(row?.name);
      if (!file || row.size !== file.data.byteLength || row.sha256 !== (await fileDigest(file.data)).sha256) throw new Error("ZIPのサイズまたはSHA-256が一致しません");
      files.delete(row.name);
    }
  }

  function validateMemberships(notes, collections, tags) {
    validateCollectionTree(collections);
    const collectionIds = new Set(collections.map(row => row.id));
    const tagIds = new Set(tags.map(row => row.id));
    for (const note of notes) {
      if (note.collectionId && !collectionIds.has(note.collectionId)) throw new Error("メモの所属コレクションがありません");
      if ((note.tags || []).some(id => !tagIds.has(id))) throw new Error("メモのタグ定義がありません");
    }
  }

  function mimeForAsset(path) {
    const extension = String(path).split(".").pop().toLowerCase();
    return IMAGE_MIME_BY_EXTENSION[extension] || "application/octet-stream";
  }

  function attachmentIdsToReplace(notePlans, existingAttachmentsByMemo) {
    return (notePlans || []).flatMap((plan) => (
      plan.attachmentsComplete ? (existingAttachmentsByMemo.get(plan.note.id) || []).map((attachment) => attachment.id) : []
    ));
  }

  function validateInventory(manifest, files) {
    if (manifest.attachmentIdentity != null && manifest.attachmentIdentity !== 1) throw new Error("未対応の添付管理形式です");
    const names = [...files.keys()];
    if (manifest.attachmentIdentity === 1 || manifest.coverage?.inventory === "sha256") {
      const metadata = new Set(["manifest.json", "collections.json", "tags.json", "settings.json", "deletions.json"]);
      for (const name of names) {
        if (!metadata.has(name) && !/^notes\/[^/\\]+\.md$/.test(name) && !/^assets\/(?!\.{1,2}$)[^/\\]+$/.test(name)) {
          throw new Error("ZIP内に未対応のパスがあります");
        }
      }
    }
    const notesCount = names.filter(name => /^notes\/.+\.md$/i.test(name)).length;
    const assetsCount = names.filter(name => /^assets\/[^/]+$/.test(name)).length;
    const countMetadata = name => {
      if (!files.has(name)) return 0;
      const rows = JSON.parse(asText(files.get(name)));
      if (!Array.isArray(rows)) throw new Error(`${name}は配列ではありません`);
      return rows.length;
    };
    const actual = { notesCount, assetsCount, collectionsCount: countMetadata("collections.json"), tagsCount: countMetadata("tags.json") };
    for (const [key, count] of Object.entries(actual)) {
      if ((Object.hasOwn(manifest, key) || manifest.attachmentIdentity === 1) && manifest[key] !== count) {
        throw new Error(`バックアップmanifestと収録件数が一致しません (${key})`);
      }
    }
    return actual;
  }

  function inspectPortableBackup(entries) {
    const manifest = parseManifest(entries);
    if (!manifest) throw new Error("バックアップのmanifest.jsonがありません");
    const files = entryMap(entries);
    if (files.size !== entries.length) throw new Error("ZIP内に同じパスが複数あります");
    const { notesCount, assetsCount, collectionsCount, tagsCount } = validateInventory(manifest, files);
    let deletionCount = null;
    if (files.has("deletions.json")) {
      const deletions = JSON.parse(asText(files.get("deletions.json")));
      if (!Array.isArray(deletions) || manifest.deletionsCount !== deletions.length) {
        throw new Error("完全削除履歴とmanifestの件数が一致しません");
      }
      deletionCount = deletions.length;
    } else if (Object.hasOwn(manifest, "deletionsCount")) {
      throw new Error("完全削除履歴がありません");
    }
    return { notes: notesCount, attachments: assetsCount,
      collections: files.has("collections.json") ? collectionsCount : null,
      tags: files.has("tags.json") ? tagsCount : null, deletionCount,
      settings: files.has("settings.json") ? "present_unverified" : manifest.coverage ? "omitted" : "unobserved" };
  }

  function parsePortableBackup(entries, { parseNote, normalizeTagDefinitions, verifyInventory = false, idFactory = () => `attachment-${Math.random().toString(36).slice(2)}` } = {}) {
    const manifest = parseManifest(entries);
    if (!manifest) return null;
    if (typeof parseNote !== "function") throw new Error("バックアップの読み込み処理を初期化できませんでした");
    const paths = new Set();
    for (const entry of entries) {
      if (paths.has(String(entry.name))) throw new Error(`ZIP内に同じパスが複数あります: ${entry.name}`);
      paths.add(String(entry.name));
    }
    const files = entryMap(entries);
    if (files.has("deletions.json") || Object.hasOwn(manifest, "deletionsCount")) {
      throw new Error("削除履歴を含むZIPです。この版では復元できません");
    }
    if (manifest.coverage?.inventory === "sha256" && (!files.has("collections.json") || !files.has("tags.json"))) throw new Error("ZIPに管理データがありません");
    if (verifyInventory || manifest.attachmentIdentity === 1) validateInventory(manifest, files);
    const settingsEntry = files.get("settings.json");
    const settings = settingsEntry ? readPortableSettings(JSON.parse(asText(settingsEntry))) : null;
    if (manifest.coverage?.settings === "theme" && !settings) throw new Error("ZIPに収録予定の設定がありません");
    const skipped = [];
    const collections = [];
    const collectionsEntry = files.get("collections.json");
    if (collectionsEntry) {
      try {
        const source = JSON.parse(asText(collectionsEntry));
        if (!Array.isArray(source)) throw new Error("配列ではありません");
        source.forEach((item, index) => { if (!safeCollection(item)) skipped.push(`collections.json:${index + 1}`); });
        if (manifest.attachmentIdentity === 1) validateCollectionTree(source);
        collections.push(...normalizeCollections(source, skipped));
        validateCollectionTree(collections);
        if (new Set(collections.map((item) => item.id)).size !== collections.length) throw new Error("コレクションIDが重複しています");
      } catch (error) {
        if (manifest.attachmentIdentity === 1 || error.code === "COLLECTION_GRAPH_INVALID" || String(error.message).includes("コレクションIDが重複")) throw error;
        skipped.push("collections.json");
      }
    } else skipped.push("collections.json");

    const tags = [];
    const tagsEntry = files.get("tags.json");
    const tagsFilePresent = Boolean(tagsEntry);
    if (tagsEntry) {
      try {
        const source = JSON.parse(asText(tagsEntry));
        if (!Array.isArray(source)) throw new Error("配列ではありません");
        const seen = new Set();
        source.forEach((item, index) => {
          const [definition] = typeof normalizeTagDefinitions === "function" ? normalizeTagDefinitions([item]) : [];
          if (!definition || seen.has(definition.id)) {
            skipped.push(`tags.json:${index + 1}`);
            return;
          }
          seen.add(definition.id);
          tags.push(definition);
        });
      } catch (_) { skipped.push("tags.json"); }
    }

    const notes = [];
    const noteIds = new Set();
    const claimedAssets = new Set();
    const claimedIds = new Set();
    const preservesAttachmentIds = manifest.attachmentIdentity === 1;
    for (const [path, entry] of files) {
      if (!path.startsWith("notes/") || !/\.md$/i.test(path)) continue;
      try {
        const firstPass = parseNote(asText(entry), {});
        const attachmentByPath = new Map();
        const declarations = firstPass.metadata?.attachments;
        const attachmentMetadata = new Map();
        const declaredIds = new Set();
        let declarationComplete = Array.isArray(declarations);
        if (preservesAttachmentIds && !Array.isArray(declarations)) throw new Error("添付管理情報がありません");
        for (const asset of Array.isArray(declarations) ? declarations : []) {
          const valid = typeof asset?.id === "string" && asset.id && typeof asset.fileName === "string" && asset.fileName;
          if (!valid || declaredIds.has(asset.id) || attachmentMetadata.has(asset.fileName)) {
            if (preservesAttachmentIds) throw new Error("添付管理情報に不正または重複したID・ファイル名があります");
            declarationComplete = false;
            continue;
          }
          attachmentMetadata.set(asset.fileName, asset);
          declaredIds.add(asset.id);
        }
        if (!declarationComplete) skipped.push(`${path}: 添付の収録範囲が不明です`);
        const referencedPaths = new Set(firstPass.assetPaths);
        attachmentMetadata.forEach((asset) => referencedPaths.add(`../assets/${asset.fileName}`));
        const noteAssets = [];
        const missingAttachmentPaths = [];
        referencedPaths.forEach((assetPath) => {
          const assetEntry = files.get(assetPath.replace(/^\.\.\//, ""));
          if (!assetEntry) { skipped.push(`${path}:${assetPath}`); missingAttachmentPaths.push(assetPath); return; }
          const storedName = assetPath.replace(/^\.\.\/assets\//, "");
          const sourceMetadata = attachmentMetadata.get(storedName) || {};
          if (preservesAttachmentIds && (!/^[A-Za-z0-9-]+$/.test(sourceMetadata.id || "") || claimedIds.has(sourceMetadata.id)
              || claimedAssets.has(assetPath) || !storedName.startsWith(`${sourceMetadata.id}.`))) {
            throw new Error("添付IDまたは保有関係が不正です");
          }
          const id = preservesAttachmentIds ? sourceMetadata.id : idFactory();
          if (preservesAttachmentIds) { claimedIds.add(id); claimedAssets.add(assetPath); }
          attachmentByPath.set(assetPath, id);
          const mimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?: *;[ -~]*)?$/i.test(sourceMetadata.mimeType || "")
            ? sourceMetadata.mimeType.toLowerCase() : mimeForAsset(storedName);
          noteAssets.push({ id, fileName: sourceMetadata.originalFileName || storedName, mimeType,
            ...Object.fromEntries(["width", "height"].filter(key => {
              if (sourceMetadata[key] == null) return false;
              if (!Number.isSafeInteger(sourceMetadata[key]) || sourceMetadata[key] < 0) throw new Error("添付の寸法が不正です");
              return true;
            }).map(key => [key, sourceMetadata[key]])),
            kind: sourceMetadata.kind || null, data: assetEntry.data });
        });
        const parsed = parseNote(asText(entry), { assets: [...attachmentByPath].map(([assetPath, id]) => ({ path: assetPath, id })) });
        const availableIds = new Set(noteAssets.map(asset => asset.id));
        const unresolved = [...extractAttachmentReferenceIds(parsed.body)].filter(id => !availableIds.has(id));
        if (unresolved.length) {
          if (preservesAttachmentIds) throw new Error("メモの添付参照に対応する本体がありません");
          missingAttachmentPaths.push(...unresolved.map(id => `attachment://${id}`));
          skipped.push(`${path}: 本体のない添付参照 ${unresolved.length}件`);
        }
        const metadata = parsed.metadata || {};
        if (metadata.revision !== undefined && (!Number.isSafeInteger(metadata.revision) || metadata.revision < 0)) throw new Error("メモのrevisionが不正です");
        if (!metadata.memoNexusId) throw new Error("メモIDがありません");
        const note = {
          ...(metadata.revision !== undefined && { revision: metadata.revision }),
          id: String(metadata.memoNexusId), title: String(metadata.title || "無題のメモ"), body: parsed.body || "",
          collectionId: metadata.collectionId == null ? null : String(metadata.collectionId), createdAt: metadata.createdAt || null,
          localCreatedAt: metadata.localCreatedAt || null, updatedAt: metadata.updatedAt || metadata.bodyUpdatedAt || null,
          bodyUpdatedAt: metadata.bodyUpdatedAt || metadata.updatedAt || null, localSavedAt: metadata.localSavedAt || null,
          isFlagged: Boolean(metadata.flagged), deletedAt: metadata.deletedAt || (metadata.trashed ? metadata.updatedAt : null),
          sortOrder: Number(metadata.sortOrder || 0),
          ...(metadata.source && { source: metadata.source }),
          tags: Array.isArray(metadata.tags) ? metadata.tags : [],
          ...(Array.isArray(metadata.explanations) && { explanations: metadata.explanations }),
          ...(metadata.fontSettings && { fontSettings: metadata.fontSettings })
        };
        if (noteIds.has(note.id)) throw new Error(`メモIDが重複しています: ${note.id}`);
        noteIds.add(note.id);
        notes.push({
          note,
          attachments: noteAssets,
          attachmentTotal: referencedPaths.size + unresolved.length,
          attachmentsComplete: declarationComplete && missingAttachmentPaths.length === 0,
          missingAttachmentPaths
        });
      } catch (error) {
        if (preservesAttachmentIds || String(error.message).includes("メモIDが重複")) throw error;
        skipped.push(path);
      }
    }
    if (preservesAttachmentIds && notes.length !== manifest.notesCount) throw new Error("復元したメモ件数が目録と一致しません");
    if (preservesAttachmentIds && (claimedAssets.size !== manifest.assetsCount || notes.some(plan => !plan.attachmentsComplete))) {
      throw new Error("添付管理情報とZIP収録物が一致しません");
    }
    if (manifest.coverage?.inventory === "sha256") {
      if (skipped.length) throw new Error("ZIPの管理データに不正な項目があります");
      validateMemberships(notes.map(plan => plan.note), collections, tags);
    }
    return { ...migrateBackup(manifest, { collections, tags, tagsFilePresent, notes, skipped, settings }), sourceVersion: manifest.version };
  }

  function backupTimestamp(value) {
    if (typeof value === "number") return new Date(value).getTime();
    return typeof value === "string" ? Date.parse(value) : NaN;
  }
  function importedWins(existing, incoming) {
    return !existing || backupTimestamp(incoming?.updatedAt) > backupTimestamp(existing.updatedAt);
  }

  const api = { BACKUP_FORMAT, BACKUP_VERSION, attachmentIdsToReplace, backupTimestamp, buildPortableBackupFiles, importedWins, inspectPortableBackup, isPortableBackup, migrateBackup, parseManifest, parsePortableBackup };
  Object.assign(api, { validateCollectionTree, validateMemberships, sealPortableFiles, verifyPortableFiles });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusBackupBundleUtils = api;
})(typeof window !== "undefined" ? window : globalThis);
