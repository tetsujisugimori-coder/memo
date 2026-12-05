(function initBackupBundleUtils(globalScope) {
  "use strict";

  const BACKUP_FORMAT = "memo-nexus-backup";
  const BACKUP_VERSION = 6;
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
    const files = entryMap(entries);
    if (files.has("manifest.json")) return true;
    if (files.has("collections.json") && (files.has("tags.json") ||
        entries.some((entry) => entry.name.startsWith("notes/") || entry.name.startsWith("assets/")))) {
      throw new Error("バックアップのmanifest.jsonがありません");
    }
    return false;
  }

  function inspectPortableBackup(entries) {
    const manifest = parseManifest(entries);
    if (!manifest) throw new Error("バックアップのmanifest.jsonがありません");
    const files = entryMap(entries);
    const notes = entries.filter(({ name }) => /^notes\/.+\.md$/i.test(name)).length;
    const attachments = entries.filter(({ name }) => name.startsWith("assets/")).length;
    const verifyCount = (field, actual) => {
      if (Object.hasOwn(manifest, field) && (!Number.isSafeInteger(manifest[field]) || manifest[field] !== actual)) {
        throw new Error("manifestとZIP内の件数が一致しません");
      }
    };
    const optionalList = (path) => {
      const file = files.get(path);
      if (!file) return null;
      const records = JSON.parse(asText(file));
      if (!Array.isArray(records)) throw new Error("バックアップのメタデータが不正です");
      return records;
    };
    const collections = optionalList("collections.json");
    const tags = optionalList("tags.json");
    const deletions = optionalList("deletions.json");
    verifyCount("notesCount", notes);
    verifyCount("assetsCount", attachments);
    verifyCount("collectionsCount", collections?.length);
    verifyCount("tagsCount", tags?.length);
    verifyCount("deletionsCount", deletions?.length);
    const deletionIds = new Set();
    for (const row of deletions || []) {
      if (row?.schemaVersion !== 1 || typeof row.noteId !== "string" || !row.noteId
          || typeof row.deletionId !== "string" || !row.deletionId || !Number.isFinite(Date.parse(row.deletedAt))
          || deletionIds.has(row.noteId)) throw new Error("完全削除履歴が不正です");
      deletionIds.add(row.noteId);
    }
    if (manifest.coverage && (manifest.coverage.deletions !== "included" || !deletions ||
        !collections || !tags || manifest.coverage.kind !== "partial")) {
      throw new Error("manifestの収録範囲が不正です");
    }
    return { version: manifest.version, notes, attachments, collections: collections?.length ?? null,
      tags: tags?.length ?? null, deletions, deletionCount: deletions?.length ?? null,
      settings: manifest.coverage ? "omitted" : "unobserved" };
  }

  function buildPortableBackupFiles({ manifest, collections = [], tagDefinitions = [], notePlans = [], assetPlans = [], deletions, normalizeTagDefinitions } = {}) {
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
    if (deletions) files.push({ name: "deletions.json", content: `${JSON.stringify(deletions, null, 2)}\n`, updatedAt: manifest.exportedAt });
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

  function mimeForAsset(path) {
    const extension = String(path).split(".").pop().toLowerCase();
    return IMAGE_MIME_BY_EXTENSION[extension] || "application/octet-stream";
  }

  function originalMimeType(value) {
    const token = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
    const mediaType = new RegExp(`^${token}/${token}(?:[ \t]*;[ \t]*${token}=(?:${token}|"[^"\\r\\n]*"))*$`);
    return typeof value === "string" && value.length <= 255 && mediaType.test(value) && !/[\x00-\x1f\x7f]/.test(value) ? value : "";
  }

  function attachmentIdsToReplace(notePlans, existingAttachmentsByMemo) {
    return (notePlans || []).flatMap((plan) => (
      plan.attachmentsComplete ? (existingAttachmentsByMemo.get(plan.note.id) || []).map((attachment) => attachment.id) : []
    ));
  }

  function parsePortableBackup(entries, { parseNote, normalizeTagDefinitions, idFactory = () => `attachment-${Math.random().toString(36).slice(2)}` } = {}) {
    const manifest = parseManifest(entries);
    if (!manifest) return null;
    if (typeof parseNote !== "function") throw new Error("バックアップの読み込み処理を初期化できませんでした");
    const paths = new Set();
    for (const entry of entries) {
      if (paths.has(String(entry.name))) throw new Error(`ZIP内に同じパスが複数あります: ${entry.name}`);
      paths.add(String(entry.name));
    }
    const files = entryMap(entries);
    const skipped = [];
    const collections = [];
    const collectionsEntry = files.get("collections.json");
    if (collectionsEntry) {
      try {
        const source = JSON.parse(asText(collectionsEntry));
        if (!Array.isArray(source)) throw new Error("配列ではありません");
        source.forEach((item, index) => { if (!safeCollection(item)) skipped.push(`collections.json:${index + 1}`); });
        collections.push(...normalizeCollections(source, skipped));
        if (new Set(collections.map((item) => item.id)).size !== collections.length) throw new Error("コレクションIDが重複しています");
      } catch (error) {
        if (String(error.message).includes("コレクションIDが重複")) throw error;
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
    const ownedAssetIds = new Set();
    for (const [path, entry] of files) {
      if (!path.startsWith("notes/") || !/\.md$/i.test(path)) continue;
      try {
        const firstPass = parseNote(asText(entry), {});
        const attachmentByPath = new Map();
        const declared = firstPass.metadata?.attachments;
        const validMetadata = Array.isArray(declared) ? declared.filter((asset) =>
          typeof asset?.id === "string" && asset.id && typeof asset.fileName === "string" && asset.fileName) : [];
        const attachmentMetadata = new Map(validMetadata.map((asset) => [asset.fileName, asset]));
        const declarationComplete = Array.isArray(declared) && attachmentMetadata.size === declared.length;
        if (!declarationComplete) skipped.push(`${path}:添付の収録範囲が不明です`);
        const referencedPaths = new Set(firstPass.assetPaths);
        attachmentMetadata.forEach((asset) => referencedPaths.add(`../assets/${asset.fileName}`));
        const noteAssets = [];
        const missingAttachmentPaths = [];
        referencedPaths.forEach((assetPath) => {
          const assetEntry = files.get(assetPath.replace(/^\.\.\//, ""));
          if (!assetEntry) { skipped.push(`${path}:${assetPath}`); missingAttachmentPaths.push(assetPath); return; }
          const storedName = assetPath.split("/").pop();
          const sourceMetadata = attachmentMetadata.get(storedName);
          const originalName = sourceMetadata?.originalFileName;
          const hasOriginalName = typeof originalName === "string" && originalName.length > 0 && !/[/\\\x00-\x1f\x7f]/.test(originalName);
          const id = hasOriginalName && /^[A-Za-z0-9-]+$/.test(sourceMetadata.id) ? sourceMetadata.id : idFactory();
          attachmentByPath.set(assetPath, id);
          const mimeType = sourceMetadata ? originalMimeType(sourceMetadata.mimeType) : mimeForAsset(assetPath);
          noteAssets.push({ id, fileName: hasOriginalName ? originalName : storedName, mimeType,
            kind: sourceMetadata?.kind || null, archivePath: assetEntry.name, data: assetEntry.data });
        });
        const parsed = parseNote(asText(entry), { assets: [...attachmentByPath].map(([assetPath, id]) => ({ path: assetPath, id })) });
        const metadata = parsed.metadata || {};
        if (!metadata.memoNexusId) throw new Error("メモIDがありません");
        const note = {
          id: String(metadata.memoNexusId), title: String(metadata.title || "無題のメモ"), body: parsed.body || "",
          collectionId: metadata.collectionId == null ? null : String(metadata.collectionId), createdAt: metadata.createdAt || null,
          localCreatedAt: metadata.localCreatedAt || null, updatedAt: metadata.updatedAt || metadata.bodyUpdatedAt || null,
          bodyUpdatedAt: metadata.bodyUpdatedAt || metadata.updatedAt || null, localSavedAt: metadata.localSavedAt || null,
          isFlagged: Boolean(metadata.flagged), deletedAt: metadata.deletedAt || (metadata.trashed ? metadata.updatedAt : null),
          sortOrder: Number(metadata.sortOrder || 0), source: metadata.source || undefined,
          tags: Array.isArray(metadata.tags) ? metadata.tags : [],
          explanations: Array.isArray(metadata.explanations) ? metadata.explanations : undefined,
          fontSettings: metadata.fontSettings || undefined,
          ...(Number.isSafeInteger(metadata.revision) && metadata.revision >= 0 ? { revision: metadata.revision } : {})
        };
        if (noteIds.has(note.id)) throw new Error(`メモIDが重複しています: ${note.id}`);
        noteIds.add(note.id);
        for (const asset of noteAssets) {
          if (ownedAssetIds.has(asset.id)) throw new Error("添付IDが重複しています");
          ownedAssetIds.add(asset.id);
        }
        notes.push({
          note,
          attachments: noteAssets,
          attachmentTotal: referencedPaths.size,
          attachmentsComplete: declarationComplete && missingAttachmentPaths.length === 0,
          missingAttachmentPaths
        });
      } catch (error) {
        if (/メモIDが重複|添付IDが重複/.test(String(error.message))) throw error;
        skipped.push(path);
      }
    }
    const assignments = notes.flatMap((plan) => plan.attachments.map((asset) => asset.archivePath));
    const assigned = new Set(assignments);
    const unresolvedAsset = assigned.size !== assignments.length
      || entries.some(({ name }) => name.startsWith("assets/") && !assigned.has(name));
    if (manifest.coverage) {
      const inventory = inspectPortableBackup(entries);
      if (unresolvedAsset || notes.length !== inventory.notes || notes.some((item) => !item.attachmentsComplete)) {
        throw new Error("バックアップの目録とメモ・添付の対応が一致しません");
      }
    } else if (unresolvedAsset) {
      skipped.push("所有メモを確定できない添付があるため、既存添付を置換しません");
      notes.forEach((plan) => { plan.attachmentsComplete = false; });
    }
    return { ...migrateBackup(manifest, { collections, tags, tagsFilePresent, notes, skipped }), sourceVersion: manifest.version };
  }

  function backupTimestamp(value) {
    if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : NaN;
    return typeof value === "string" && value.trim() ? Date.parse(value) : NaN;
  }

  function importedWins(existing, incoming) {
    return !existing || backupTimestamp(incoming?.updatedAt) > backupTimestamp(existing?.updatedAt);
  }

  const api = { backupTimestamp, inspectPortableBackup, originalMimeType, BACKUP_FORMAT, BACKUP_VERSION, attachmentIdsToReplace, buildPortableBackupFiles, importedWins, isPortableBackup, migrateBackup, parseManifest, parsePortableBackup };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusBackupBundleUtils = api;
})(typeof window !== "undefined" ? window : globalThis);
