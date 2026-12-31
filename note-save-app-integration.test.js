"use strict";

const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { removeDuplicateFigureIds, serializeImageBlock, splitImageBlocks, replaceImageBlock } = require("./attachment-utils.js");
const { serializeTimelineBlock, splitTimelineBlocks } = require("./timeline-block-utils.js");
const { createDraftMirrorScheduler } = require("./draft-mirror-scheduler.js");
const { createNoteSaveFoundation, createSaveRequest, normalizeRevision } = require("./note-save-foundation.js");
const noteConflictStore = require("./note-conflict-store.js");
const { createCodexThreadSaveCoordinator, isCodexThreadSaveRequest, mergeStoredCodexThread } = require("./codex-chat-utils.js");
const { buildPortableBackupFiles } = require("./backup-bundle-utils.js");
const { applyLocalSaveSuccess, classifyLocalSaveFailure, createLocalSaveState, transitionLocalSaveState } = require("./local-save-state.js");
const { serializeLocalNote } = require("./local-markdown.js");
const { buildMemoLinkRelationIndex, rewriteMemoLinksFromRenameNotification, rewriteResolvedMemoLinks } = require("./memo-link-utils.js");
const {
  attachmentExtension,
  buildManifest,
  contentHash,
  deleteLocalConflictResolution,
  hasExternalModification,
  localConflictResolutionFileName,
  localConflictResolutionMatches,
  managedMarkdownComparableHash,
  normalizeSyncState,
  safeStableNoteFileName,
  serializeCollections
} = require("./local-sync-utils.js");

const appSource = fs.readFileSync(require.resolve("./app.js"), "utf8");

function sourceBetween(start, end) {
  const startIndex = appSource.indexOf(start);
  const endIndex = appSource.indexOf(end, startIndex + start.length);
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`);
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`);
  return appSource.slice(startIndex, endIndex);
}

const openNoteSource = sourceBetween("function openNote(id)", "async function initPopout");
const saveCoreSource = sourceBetween("function currentNote()", "function handleNoteSaveStateChange");
const saveHandlersSource = sourceBetween("function handleNoteSaveStateChange", "function popoutUrlForMemo");
const memoLinkRenameSyncSource = sourceBetween("function rememberProcessedMemoLinkRenameSync", "async function refreshMemoFromOtherWindow");
const draftMirrorHelpersSource = sourceBetween("function scheduleDraftMirror", "// IndexedDBより新しいドラフト");
const scheduleSaveSource = sourceBetween("function scheduleSave(", "function captureUndoSnapshot");
const typingInputSource = sourceBetween("function captureUndoSnapshot", "function shouldForceUndoSnapshot");
const updateTagsSource = sourceBetween("async function updateCurrentNoteTags", "function setNoteTagStatus");
const localSaveTargetSource = sourceBetween("async function localSaveTargetsMatch", "async function persistLocalSaveSettings");
const localSavePreflightSource = sourceBetween("async function optionalLocalText", "function buildLocalSaveLiveNoteIndex");
const localSaveMetadataSource = sourceBetween("function buildLocalSaveLiveNoteIndex", "async function performLocalWorkspaceSave");
const performLocalWorkspaceSaveSource = sourceBetween("async function performLocalWorkspaceSave", "async function selectLocalSaveFolder");
const updateNotesTransactionSource = sourceBetween("function prepareNoteSnapshotsInTransaction", "function collectionExists");
const memoLinkRenameRepairSource = sourceBetween("function reconcileMemoLinkRenameStoredNote", "// Codexスレッド要求は");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function createProductionBatchWriterHarness(initialNotes) {
  const stored = new Map(initialNotes.map((note) => [note.id, structuredClone(note)]));
  const recovery = new Map();
  const notifications = [];
  let transactionCount = 0;
  const db = {
    transaction() {
      transactionCount += 1;
      let pendingReads = 0;
      let completionQueued = false;
      let aborted = false;
      const stagedWrites = new Map();
      const stagedRecovery = new Map();
      const transaction = {
        error: null,
        objectStore(name) { return name === "note-conflicts" ? recoveryStore : store; },
        abort() {
          if (aborted) return;
          aborted = true;
          queueMicrotask(() => transaction.onabort?.());
        },
        oncomplete: null,
        onerror: null,
        onabort: null
      };
      const finishIfReady = () => {
        if (aborted || pendingReads || completionQueued) return;
        completionQueued = true;
        queueMicrotask(() => {
          if (aborted) return;
          stagedWrites.forEach((note, id) => stored.set(id, structuredClone(note)));
          stagedRecovery.forEach((record, id) => recovery.set(id, structuredClone(record)));
          transaction.oncomplete?.();
        });
      };
      const store = {
        get(id) {
          pendingReads += 1;
          const request = { result: undefined, onsuccess: null };
          queueMicrotask(() => {
            request.result = stored.has(id) ? structuredClone(stored.get(id)) : undefined;
            request.onsuccess?.();
            pendingReads -= 1;
            finishIfReady();
          });
          return request;
        },
        put(note) { stagedWrites.set(note.id, structuredClone(note)); }
      };
      const recoveryStore = {
        get(id) {
          pendingReads += 1;
          const request = { result: undefined, onsuccess: null };
          queueMicrotask(() => {
            request.result = recovery.has(id) ? structuredClone(recovery.get(id)) : undefined;
            request.onsuccess?.(); pendingReads -= 1; finishIfReady();
          });
          return request;
        },
        add(record) { stagedRecovery.set(record.id, structuredClone(record)); }
      };
      queueMicrotask(finishIfReady);
      return transaction;
    }
  };
  const context = vm.createContext({
    db,
    noteConflictStore,
    noteSaveBases: new Map(initialNotes.map((note) => [note.id, structuredClone(note)])),
    noteConflictStates: new Map(),
    noteConflictAttemptId: (note) => `batch-${note.id}-${note.revision}`,
    noteConflictOwnerId: "isolated-batch-test",
    normalizeNoteRevision: normalizeRevision,
    cloneNoteSnapshot: structuredClone,
    mergeStoredCodexThread,
    notifyMemoChanged: (note) => notifications.push(structuredClone(note)),
    markLocalWorkspacePending() {},
    guardNoteWrites: (_transaction, _noteIds, write) => write(),
    noteTransactionError: (transaction) => transaction.error || new Error("transaction failed"),
    STORE_NAME: "notes",
    TOMBSTONE_STORE_NAME: "tombstones"
  });
  vm.runInContext(`${updateNotesTransactionSource}\nglobalThis.updateNotesTransactionForHarness = updateNotesTransaction;`, context);
  return {
    notifications,
    stored,
    recovery,
    transactionCount: () => transactionCount,
    updateNotesTransaction: context.updateNotesTransactionForHarness
  };
}

function createProductionMemoLinkRenameRepairHarness(initialNotes) {
  const stored = new Map(initialNotes.map((note) => [note.id, structuredClone(note)]));
  const notifications = [];
  let writeCount = 0;
  const db = {
    transaction() {
      let pendingReads = 0;
      let completionQueued = false;
      let aborted = false;
      const stagedWrites = new Map();
      const transaction = {
        error: null,
        objectStore() { return store; },
        abort() {
          aborted = true;
          queueMicrotask(() => transaction.onabort?.());
        },
        oncomplete: null,
        onerror: null,
        onabort: null
      };
      const finishIfReady = () => {
        if (aborted || pendingReads || completionQueued) return;
        completionQueued = true;
        queueMicrotask(() => {
          if (aborted) return;
          stagedWrites.forEach((note, id) => stored.set(id, structuredClone(note)));
          transaction.oncomplete?.();
        });
      };
      const store = {
        get(id) {
          pendingReads += 1;
          const request = { result: undefined, onsuccess: null, onerror: null, error: null };
          queueMicrotask(() => {
            request.result = stored.has(id) ? structuredClone(stored.get(id)) : undefined;
            request.onsuccess?.();
            pendingReads -= 1;
            finishIfReady();
          });
          return request;
        },
        put(note) {
          writeCount += 1;
          stagedWrites.set(note.id, structuredClone(note));
        }
      };
      queueMicrotask(finishIfReady);
      return transaction;
    }
  };
  const context = vm.createContext({
    db,
    STORE_NAME: "notes",
    TOMBSTONE_STORE_NAME: "tombstones",
    cloneNoteSnapshot: structuredClone,
    normalizeNoteRevision: normalizeRevision,
    rewriteMemoLinksFromRenameNotification,
    timestampValue(value) {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : null;
    },
    guardNoteWrites: (_transaction, _noteIds, write) => write(),
    noteTransactionError: (transaction) => transaction.error || new Error("transaction failed"),
    notifyMemoChanged: (note) => notifications.push(structuredClone(note)),
    markLocalWorkspacePending() {}
  });
  vm.runInContext(`${memoLinkRenameRepairSource}\nglobalThis.reconcileForHarness = reconcileMemoLinkRenameStoredNote;`, context);
  return {
    notifications,
    reconcile: context.reconcileForHarness,
    stored,
    writeCount: () => writeCount
  };
}

function createHarness({
  writer,
  ensureTags = async () => {},
  initialNotes: providedNotes = null,
  localFsDriver = null,
  noteCount = 2,
  typingDerivedUiScheduler = null,
  compositionRecoveryFails = false
} = {}) {
  const timers = new Map();
  const draftTimers = new Map();
  const consoleLogs = [];
  const memoLinkRenameNotifications = [];
  const memoLinkRenameRepairWrites = [];
  let timerSequence = 0;
  let draftTimerSequence = 0;
  let figureNormalizationCalls = 0;
  const initialNotes = providedNotes || Array.from({ length: noteCount }, (_, index) => {
    const id = index === 0 ? "A" : index === 1 ? "B" : `N${String(index + 1).padStart(3, "0")}`;
    return { id, title: id, body: `${id}0`, revision: 0, tags: [], collectionId: "old", updatedAt: 1 };
  });
  const storedNotesById = new Map(initialNotes.map((note) => [note.id, structuredClone(note)]));
  const externalWriter = writer || (async () => {});
  const persistingWriter = async (value, options = {}) => {
    const items = Array.isArray(value) ? value : [value];
    const savedItems = items.map((note) => options.preserveStoredCodexThread
      ? mergeStoredCodexThread(note, storedNotesById.get(note.id))
      : note);
    const savedValue = Array.isArray(value) ? savedItems : savedItems[0];
    await externalWriter(savedValue, options);
    savedItems.forEach((note) => storedNotesById.set(note.id, structuredClone(note)));
    return Array.isArray(value) ? savedItems.map((note) => structuredClone(note)) : structuredClone(savedItems[0]);
  };
  const persistCodexThread = async (snapshot, beforeWrite) => {
    if (beforeWrite) await beforeWrite();
    const stored = storedNotesById.get(snapshot.noteId);
    if (!stored || stored.deletedAt) throw new Error("Codex thread note unavailable");
    const saved = structuredClone(stored);
    if (snapshot.codexChat) saved.codexChat = structuredClone(snapshot.codexChat);
    else delete saved.codexChat;
    storedNotesById.set(saved.id, saved);
    return structuredClone(saved);
  };
  const defaultLocalFsDriver = {
    name: "mock-local-folder",
    async queryPermission() { return "granted"; },
    async resolveWorkspaceRoot() { throw Object.assign(new Error("not found"), { name: "NotFoundError" }); },
    async ensureWorkspaceLayout(root) { return { root }; },
    async readJson(_root, _path, fallback) { return structuredClone(fallback); },
    async readText() { throw Object.assign(new Error("not found"), { name: "NotFoundError" }); },
    async writeFile() {},
    async writeJson() {},
    async claimWriteIntent() { return true; },
    async completeWriteIntent() { return true; },
    async putConfig() {},
    async getConfig() { return undefined; },
    async getTargetExclusions() { return { pending: [], committed: [] }; },
    async appendPendingExclusion(_db, _storeName, path) { return [path]; },
    async removePendingExclusions() { return []; },
    async deleteConfig() {}
  };
  const context = vm.createContext({
    console: { error() {}, warn() {}, log(...args) { consoleLogs.push(args); } },
    consoleLogs,
    memoLinkRenameNotifications,
    memoLinkRenameRepairWrites,
    createDraftMirrorScheduler,
    startupResilience: require("./startup-resilience.js"),
    removeDuplicateFigureIds: (...args) => { figureNormalizationCalls += 1; return removeDuplicateFigureIds(...args); },
    figureNormalizationCallsForHarness: () => figureNormalizationCalls,
    createNoteSaveFoundation,
    createSaveRequest,
    createCodexThreadSaveCoordinator,
    isCodexThreadSaveRequest,
    normalizeNoteRevision: normalizeRevision,
    mergeStoredCodexThread,
    applyLocalSaveSuccess,
    attachmentExtension,
    buildManifest,
    buildPortableBackupFiles,
    buildMemoLinkRelationIndex,
    classifyLocalSaveFailure,
    contentHash,
    createLocalSaveState,
    deleteLocalConflictResolution,
    hasExternalModification,
    localConflictResolutionFileName,
    localConflictResolutionMatches,
    managedMarkdownComparableHash,
    normalizeSyncState,
    safeStableNoteFileName,
    serializeCollections,
    serializeLocalNote,
    transitionLocalSaveState,
    rewriteResolvedMemoLinks,
    rewriteMemoLinksFromRenameNotification,
    structuredClone,
    initialNotes,
    Blob,
    crypto: { randomUUID: () => `request-${Math.random()}`, subtle: webcrypto.subtle },
    writer: persistingWriter,
    persistCodexThread,
    storedNotesForHarness: async () => [...storedNotesById.values()].map((note) => structuredClone(note)),
    storedNoteForHarness: (noteId) => storedNotesById.has(noteId) ? structuredClone(storedNotesById.get(noteId)) : null,
    replaceStoredNoteForHarness: (note) => storedNotesById.set(note.id, structuredClone(note)),
    notifyMemoLinkRenamed: (message) => memoLinkRenameNotifications.push(structuredClone(message)),
    localFs: localFsDriver || defaultLocalFsDriver,
    MemoNexusTypingDerivedUiScheduler: typingDerivedUiScheduler,
    ensureTags,
    queueMicrotask,
    getMemoSyncDecision: require("./memo-popout-utils.js").getMemoSyncDecision,
    noteConflictStore,
    compositionRecoveryFails,
    setTimeout(callback) {
      timerSequence += 1;
      timers.set(timerSequence, callback);
      return timerSequence;
    },
    clearTimeout(id) { timers.delete(id); },
    setDraftTimeout(callback) {
      draftTimerSequence += 1;
      draftTimers.set(draftTimerSequence, { callback, cleared: false, ran: false });
      return draftTimerSequence;
    },
    clearDraftTimeout(id) {
      const record = draftTimers.get(id);
      if (record) record.cleared = true;
    }
  });

  vm.runInContext(`
    let notes = structuredClone(initialNotes);
    let currentId = "A";
    let pendingAiTextSelection = null;
    const aiAssistantState = { selectedTextSnapshot: null };
    let saveTimer = null;
    let scheduledSaveNoteId = null;
    let isLocalMemoDirty = false;
    let localDirtyMemoId = null;
    let pendingMemoSync = null;
    let editorCompositionNoteId = null;
    let titleCompositionNoteId = null;
    let compositionUndoSnapshot = null;
    let completedComposition = null;
    let undoStack = [], redoStack = [];
    const UNDO_LIMIT = 50;
    const noteCompositionWaiters = new Map();
    let lastUndoSnapshotAt = 0;
    let layoutMode = "wide";
    let isPopoutWindow = false;
    const typingPerformanceEnabled = false;
    const createTypingPerformanceMeasurement = () => null;
    const resetEditorCaretIdle = () => {};
    const measureTypingPerformanceOperation = (_durations, _name, operation) => operation();
    let registeredTags = ["tag-a", "tag-b"];
    const noteLiveDrafts = new Map();
    const noteSaveBases = new Map();
    const noteStoredSnapshots = new WeakMap();
    const noteConflictStates = new Map();
    const confirmedSaveRevisions = new Map();
    const noteConflictOwnerId = "synthetic-ime-tab";
    const putNote = async (candidate, options) => {
      if (options.expectedBase !== undefined) throw new Error("unexpected writable conflict base");
      const records = noteConflictStore.conflictRecords(candidate, undefined, storedNoteForHarness(candidate.id), options.conflictRequestId, noteConflictOwnerId);
      throw noteConflictStore.conflictError(candidate, records, !compositionRecoveryFails);
    };
    const noteConflictAttempts = new Map();
    const noteConflictResolutions = new Map();
    const refreshNoteConflictUi = () => {};
    ${sourceBetween("function noteConflictAttemptId", "function noteConflictUiError")}
    const noteSaveBeforeBodies = new Map();
    const noteSaveUiChanges = new Map();
    const memoLinkRenameSaveTasks = new Map();
    const processedMemoLinkRenameSyncIds = new Set();
    const pendingMemoLinkRenameSyncs = new Map();
    const memoLinkRenameSyncIntents = new Map();
    const memoLinkRenameSyncNoteTails = new Map();
    const titleInput = { value: initialNotes[0]?.title || "A" };
    const editor = { value: initialNotes[0]?.body || "A0", selectionStart: 0, selectionEnd: 0, selectionDirection: "none", focus() {}, setSelectionRange(start, end, direction = "none") { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; } };
    const noteTagInput = { value: "" };
    const tableAxisSelections = { clear() {} };
    let pendingTableAxisDeletion = null;
    let tagRenderIds = [];
    let renderAllCount = 0;
    let renderListCount = 0;
    let invalidateTermRelationIndexCount = 0;
    let typingDerivedRenderCount = 0;
    let saveMetaRenderCount = 0;
    let saveDiscoveryRenderCount = 0;
    let saveLinkStatsRenderCount = 0;
    let saveCodexNotificationCount = 0;
    let collectionExplorerRenderCount = 0;
    let collectionTitleUpdateCount = 0;
    let tagPanelRenderCount = 0;
    let memoListRenderCount = 0;
    let previewRenderCount = 0;
    let relatedRenderCount = 0;
    let textStatsRenderCount = 0;
    let tableEditorsRenderCount = 0;
    let geometryEditorsRenderCount = 0;
    let aiTargetRenderCount = 0;
    let extractLinksCount = 0;
    let renderAllOptions = [];
    let saveStatuses = [];
    let saveStatusNotices = [];
    let lastDiscovery = "";
    let localSaveSettings = { enabled: true };
    let localDirectoryHandle = localFs;
    const localSaveTargetBinding = null;
    let localSaveTargetGeneration = 0;
    let localTargetOperationEpoch = 0;
    let localSavePermissionApprovedGeneration = 0; // synthetic test harness starts with an approved handle.
    let localSaveAttemptEpoch = 0;
    let localSaveOutcomeUnknown = false;
    let localSaveConfigVerified = true;
    let startupRecoveryActive = false;
    let localSaveState = createLocalSaveState({ status: "pending", pendingChanges: true });
    let localSyncState = normalizeSyncState();
    let localWorkspaceChangeVersion = 0;
    const localConflictResolutions = new Map();
    let localPendingExclusions = new Set();
    const localSaveStatusHistory = [];
    const db = {};
    const LOCAL_CONFIG_STORE_NAME = "localConfig";
    const APP_VERSION = "0.5.0";
    const window = { MemoNexusCodexChat: { onMemoChanged() { saveCodexNotificationCount += 1; } } };
    const document = { title: "" };
    const draftMirrorWrites = [];
    let failNextMirrorWrite = false;
    let latestMirrorPayload = null;
    let codexThreadSaveCoordinator;
    let codexBeforeWrite = null;
    const noteSaveFoundation = createNoteSaveFoundation({
      writeSnapshot: (snapshot, request) => isCodexThreadSaveRequest(request)
        ? noteSaveFoundation.runExclusive([snapshot.noteId], () => codexThreadSaveCoordinator.isCurrentRequest(request)
          ? persistCodexThread(snapshot, codexBeforeWrite).then((saved) => {
            codexThreadSaveCoordinator.markPersisted(request);
            return saved;
          })
          : Promise.resolve(snapshot))
        : writer(snapshot, { preserveStoredCodexThread: true }),
      onStateChange: handleNoteSaveStateChange,
      onSaveSuccess: (request, state, notificationContext) => {
        if (!isCodexThreadSaveRequest(request)) handleNoteSaveSuccess(request, state, notificationContext);
      },
      onSaveError: (request, error, state, notificationContext) => {
        if (!isCodexThreadSaveRequest(request)) handleNoteSaveError(request, error, state, notificationContext);
      },
      logError() {}
    });
    codexThreadSaveCoordinator = createCodexThreadSaveCoordinator({ foundation: noteSaveFoundation, createSaveRequest });
    const noop = () => {};
    const setRelatedDrawerOpen = noop;
    const syncLegacyDirtyStateOriginal = noop;
    const renderMemoSyncNotice = noop;
    const removeDraftMirrorForNote = (noteId) => { draftMirrorScheduler.cancelNote(noteId); };
    const renderNoteFlagButton = noop;
    const renderNoteTags = (note) => { tagRenderIds.push(note?.id || null); };
    const setNoteTagStatus = noop;
    const hideNoteTagOptions = noop;
    const renderNoteMeta = noop;
    const renderTextStats = () => { textStatsRenderCount += 1; };
    const renderList = () => { renderListCount += 1; };
    const renderAll = () => {
      renderAllCount += 1;
      renderAllOptions.push({ full: true });
      collectionExplorerRenderCount += 1;
      tagPanelRenderCount += 1;
      typingDerivedRenderCount += 1;
    };
    const renderCurrentNoteSaveSuccessUi = ({ titleChanged = false } = {}) => {
      saveMetaRenderCount += 1;
      saveDiscoveryRenderCount += 1;
      saveLinkStatsRenderCount += 1;
      saveCodexNotificationCount += 1;
      if (titleChanged) collectionTitleUpdateCount += 1;
    };
    const renderCollectionExplorer = () => { collectionExplorerRenderCount += 1; };
    const renderMemoListPanel = () => {
      memoListRenderCount += 1;
      typingDerivedRenderCount += 1;
    };
    const renderTableBlockEditors = () => { tableEditorsRenderCount += 1; };
    const renderGeometryBlockEditors = () => { geometryEditorsRenderCount += 1; };
    const applyEffectiveFontSettings = noop;
    const renderPreview = () => { previewRenderCount += 1; };
    const renderAttachmentsForCurrentNote = noop;
    const renderRelated = () => { relatedRenderCount += 1; };
    const renderDiscovery = noop;
    const updateUndoButton = noop;
    const renderAiUi = noop;
    const renderTagPanel = () => { tagPanelRenderCount += 1; };
    const updateAiTargetPreview = () => { aiTargetRenderCount += 1; };
    const renderNoteTagOptions = noop;
    const setSaveStatus = (status) => { saveStatuses.push(status); };
    const setSaveStatusNotice = (notice) => { saveStatusNotices.push(notice); };
    const timestampValue = (value) => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const invalidateTermRelationIndex = () => { invalidateTermRelationIndexCount += 1; };
    const cloneNoteSnapshot = (value) => structuredClone(value);
    const activeNotes = () => notes.filter((note) => !note.deletedAt);
    const extractExplicitTerms = (body) => {
      extractLinksCount += 1;
      const text = String(body || "");
      const links = [];
      let offset = 0;
      while (true) {
        const start = text.indexOf("[[", offset);
        if (start === -1) break;
        const end = text.indexOf("]]", start + 2);
        if (end === -1) break;
        const link = text.slice(start + 2, end).trim();
        if (link) links.push(link);
        offset = end + 2;
      }
      return links;
    };
    const buildDiscoveryMessage = () => "discovered";
    const normalizeTagIds = (tags) => Array.isArray(tags) ? [...tags] : [];
    const restrictTagIds = (tags) => normalizeTagIds(tags).filter((tag) => registeredTags.includes(tag));
    const titleFromBody = (body) => String(body).split(/\\r?\\n/).find(Boolean) || "";
    const compareDateTimes = (left, right) => Number(left || 0) - Number(right || 0);
    const getStoredNotes = () => storedNotesForHarness();
    const getStoredNoteSnapshots = async (noteIds) => new Map(noteIds.map((noteId) => [
      noteId,
      storedNoteForHarness(noteId)
    ]).filter(([, note]) => note));
    const updateNotesTransaction = async (items, options = {}) => {
      options.validateBeforePut?.();
      const prepared = items.map((note) => options.prepareStoredNote
        ? options.prepareStoredNote(note, storedNoteForHarness(note.id))
        : options.preserveStoredCodexThread
          ? mergeStoredCodexThread(note, storedNoteForHarness(note.id))
          : note);
      options.validateBeforePut?.();
      return writer(prepared, { batch: true, ...options, prepareStoredNote: null });
    };
    async function reconcileMemoLinkRenameStoredNote(noteId, rename) {
      const stored = storedNoteForHarness(noteId);
      if (!stored || stored.deletedAt) return { changed: false, savedNote: stored };
      const nextNote = structuredClone(stored);
      let titleChanged = false;
      let bodyChanged = false;
      if (noteId === rename.targetNoteId && String(nextNote.title || "") === String(rename.oldTitle || "")) {
        nextNote.title = rename.newTitle;
        titleChanged = true;
      }
      if ((rename.resolvedSourceNoteIds || []).includes(noteId)) {
        const rewritten = rewriteMemoLinksFromRenameNotification(nextNote.body, { ...rename, sourceNoteId: noteId });
        if (rewritten.changed) {
          nextNote.body = rewritten.body;
          bodyChanged = true;
        }
      }
      const storedRevision = normalizeNoteRevision(stored.revision);
      const notifiedRevision = normalizeNoteRevision(rename.revisions?.[noteId]);
      const revisionNeedsRepair = storedRevision < notifiedRevision;
      if (!titleChanged && !bodyChanged && !revisionNeedsRepair) return { changed: false, savedNote: stored };
      const contentChanged = titleChanged || bodyChanged;
      nextNote.revision = Math.max(storedRevision, notifiedRevision) + (contentChanged ? 1 : 0);
      if (contentChanged) {
        const changedAt = Math.max(Date.now(), timestampValue(stored.updatedAt) ?? 0, timestampValue(rename.updatedAt) ?? 0);
        nextNote.updatedAt = changedAt;
        if (bodyChanged) nextNote.bodyUpdatedAt = changedAt;
      }
      replaceStoredNoteForHarness(nextNote);
      memoLinkRenameRepairWrites.push(structuredClone(nextNote));
      return { changed: true, savedNote: structuredClone(nextNote) };
    }
    const ensureRegisteredTagsForNotes = () => ensureTags();
    const getAllCollections = async () => [];
    const getAllTagDefinitions = async () => [];
    const getAttachmentsForMemo = async () => [];
    const normalizeTagDefinitions = (items) => Array.isArray(items) ? items : [];
    const sanitizeWindowsName = (value) => String(value || "note").replace(/[^\\w.-]+/g, "-");
    function setLocalSaveState(status, patch = {}) {
      localSaveState = transitionLocalSaveState(localSaveState, status, patch);
      localSaveStatusHistory.push(status);
    }
    async function optionalLocalText(root, path) {
      try { return await localFs.readText(root, path); }
      catch (error) {
        if (error?.name === "NotFoundError") return null;
        throw error;
      }
    }

    const DRAFT_STORAGE_KEY = "synthetic-draft-mirror";
    const UNCLASSIFIED_COLLECTION_ID = "unclassified";
    const localStorage = {
      setItem(key, value) {
        if (key !== DRAFT_STORAGE_KEY) throw new Error("unexpected draft key");
        if (failNextMirrorWrite) { failNextMirrorWrite = false; throw new Error("synthetic mirror write failure"); }
        const draft = JSON.parse(value);
        latestMirrorPayload = draft;
        draftMirrorWrites.push({ id: draft.id, revision: noteForSave(draft.id).revision,
          title: draft.title, body: draft.body, currentIdAtWrite: currentId });
      }
    };
    ${sourceBetween("function saveCurrentDraftMirror(", "function scheduleDraftMirror(")}
    const draftMirrorScheduler = createDraftMirrorScheduler({
      delay: 200,
      setTimer: setDraftTimeout,
      clearTimer: clearDraftTimeout,
      getCurrentNoteId: () => currentId,
      onFlush: saveCurrentDraftMirror
    });
    globalThis.MemoNexusDraftMirrorScheduler = draftMirrorScheduler;

    ${draftMirrorHelpersSource}
    ${openNoteSource}
    ${saveCoreSource}
    ${saveHandlersSource}
    ${memoLinkRenameSyncSource}
    ${sourceBetween("async function refreshMemoFromOtherWindow", "function renderNoteFlagButton")}
    ${scheduleSaveSource}
    ${typingInputSource}
    const UNDO_INPUT_INTERVAL_MS = 800;
    ${sourceBetween("function shouldForceUndoSnapshot", "function pushUndoSnapshot")}
    ${sourceBetween("function pushUndoSnapshot", "function undoLastEdit")}
    ${sourceBetween("function undoLastEdit", "function updateUndoButton")}
    ${updateTagsSource}
    ${localSaveTargetSource}
    ${localSavePreflightSource}
    ${localSaveMetadataSource}
    ${performLocalWorkspaceSaveSource}

    notes.forEach((note) => noteSaveFoundation.registerNote(note.id, note.revision));
    globalThis.harness = {
      foundation: noteSaveFoundation,
      openNote,
      scheduleSave,
      updateCurrentNoteTags,
      mutateNotesAtomically,
      applyLocalSaveMetadata,
      buildLocalSaveLiveNoteIndex,
      localSaveBoundaryChanged,
      performLocalWorkspaceSave,
      enqueueNoteSave,
      applyMemoLinkRenameSync, refreshMemoFromOtherWindow,
      setBeforeLocalSaveMetadataTransaction(callback) {
        performLocalWorkspaceSave.beforeMetadataTransaction = callback;
      },
      async switchLocalSaveTarget(handle) {
        await setLocalSaveTarget(handle);
        // Synthetic test grants only the newly selected fixture handle.
        localSavePermissionApprovedGeneration = localSaveTargetGeneration;
        setLocalSaveState(handle ? "pending" : "unconfigured", {
          directoryName: handle?.name || "",
          pendingChanges: Boolean(handle),
          errorCode: "",
          errorMessage: "",
          requiresUserAction: false
        });
      },
      async saveCodexThread(noteId, codexChat, beforeWrite = null) {
        const current = noteForSave(noteId);
        const threadId = codexChat?.threadId || current?.codexChat?.threadId;
        codexBeforeWrite = beforeWrite;
        try {
          const result = await codexThreadSaveCoordinator.enqueue({ noteId, threadId, codexChat });
          if (codexThreadSaveCoordinator.wasPersisted(result.request)) {
            const targets = new Set([notes.find((note) => note.id === noteId), noteLiveDrafts.get(noteId)].filter(Boolean));
            targets.forEach((target) => {
              if (codexChat) target.codexChat = structuredClone(codexChat);
              else delete target.codexChat;
            });
          }
          return result;
        } finally {
          codexBeforeWrite = null;
        }
      },
      codexState(threadId) { return codexThreadSaveCoordinator.getState(threadId); },
      writeFullReplacement(items) { return writer(items, { batch: true, preserveStoredCodexThread: false }); },
      runNextTimer() {
        const entry = timersForHarness().entries().next().value;
        if (!entry) return false;
        const [id, callback] = entry;
        clearTimeout(id);
        callback();
        return true;
      },
      runAllDraftTimersIncludingCleared() {
        while (true) {
          const record = [...draftTimersForHarness().values()].find((item) => !item.ran);
          if (!record) return;
          record.ran = true;
          record.callback();
        }
      },
      state() {
        return {
          currentId,
          title: titleInput.value,
          body: editor.value,
          figureNormalizationCalls: figureNormalizationCallsForHarness(),
          selectionStart: editor.selectionStart,
          selectionEnd: editor.selectionEnd,
          selectionDirection: editor.selectionDirection,
          notes: structuredClone(notes),
          timers: timersForHarness().size,
          tagRenderIds: [...tagRenderIds]
          ,renderAllCount
          ,renderListCount
          ,invalidateTermRelationIndexCount
          ,typingDerivedRenderCount
          ,saveMetaRenderCount
          ,saveDiscoveryRenderCount
          ,saveLinkStatsRenderCount
          ,saveCodexNotificationCount
          ,renderAllOptions: structuredClone(renderAllOptions)
          ,collectionExplorerRenderCount
          ,collectionTitleUpdateCount
          ,tagPanelRenderCount
          ,memoListRenderCount
          ,previewRenderCount
          ,relatedRenderCount
          ,textStatsRenderCount
          ,tableEditorsRenderCount
          ,geometryEditorsRenderCount
          ,aiTargetRenderCount
          ,extractLinksCount
          ,lastDiscovery
          ,saveStatuses: [...saveStatuses]
          ,saveStatusNotices: [...saveStatusNotices]
          ,localSaveState: structuredClone(localSaveState)
          ,localSaveStatusHistory: [...localSaveStatusHistory]
          ,localSyncState: structuredClone(localSyncState)
          ,localPendingExclusions: [...localPendingExclusions]
          ,consoleLogs: structuredClone(consoleLogs)
          ,localWorkspaceChangeVersion
          ,documentTitle: document.title
          ,draftMirrorPendingNoteId: draftMirrorScheduler.pendingNoteId()
          ,draftMirrorWrites: structuredClone(draftMirrorWrites)
          ,drafts: [...noteLiveDrafts.values()].map((note) => structuredClone(note))
          ,memoLinkRenameNotifications: structuredClone(memoLinkRenameNotifications)
          ,memoLinkRenameRepairWrites: structuredClone(memoLinkRenameRepairWrites)
          ,pendingMemoSync: structuredClone(pendingMemoSync)
        };
      },
      bumpLocalWorkspaceChangeVersion() { localWorkspaceChangeVersion += 1; },
      addLocalPendingExclusion(noteId) { localPendingExclusions.add(noteId); },
      storedNotes: () => storedNotesForHarness(),
      replaceStoredNote(note) { replaceStoredNoteForHarness(note); },
      setEditorComposition(noteId) { editorCompositionNoteId = noteId; },
      setTitleComposition(noteId) { titleCompositionNoteId = noteId; },
      beginIME(field) { rememberCompositionUndoSnapshot(currentId, field); if (field === "title") titleCompositionNoteId = currentId; else editorCompositionNoteId = currentId; },
      async endIME(field) { const id = currentId; if (field === "title") titleCompositionNoteId = null; else editorCompositionNoteId = null; finishNoteEditorComposition(id); await Promise.resolve(); await Promise.resolve(); },
      undoHistory() { return structuredClone(undoStack); },
      undoLastEdit, redoLastEdit,
      compositionConflict() { return structuredClone(noteConflictStates.get(currentId)); },
      forceMirror() { return forceFlushDraftMirror(currentId); },
      failNextMirror() { failNextMirrorWrite = true; },
      mirrorPayload() { return structuredClone(latestMirrorPayload); },
      flushPendingMemoLinkRenameSyncs,
      beforeInput(inputType) { captureUndoSnapshot({ inputType }); },
      genericEdit(field, value) {
        const input = field === "title" ? titleInput : editor;
        input.selectionStart = 0;
        input.selectionEnd = input.value.length;
        captureUndoSnapshot({ target: input, inputType: "insertText", data: value });
        input.value = value;
        if (field === "title") handleTitleTypingInput({ inputType: "insertText" });
        else handleEditorTypingInput({ inputType: "insertText" });
      },
      bodyInput(inputType) { handleEditorTypingInput({ inputType }); },
      titleInput(inputType) { handleTitleTypingInput({ inputType }); },
      select(start, end, direction) { editor.setSelectionRange(start, end, direction); },
      edit(title, body) { titleInput.value = title; editor.value = body; },
      setCurrentId(id) { currentId = id; },
      markDraftDirty(id) {
        const draft = structuredClone(noteForSave(id));
        draft.revision = noteSaveFoundation.markChanged(id, draft.revision);
        noteLiveDrafts.set(id, draft);
        const index = notes.findIndex((note) => note.id === id);
        if (index === -1) notes.unshift(draft); else notes[index] = draft;
        return draft;
      },
      noteIds() { return notes.map((note) => note.id); },
      liveNote(id) { return noteForSave(id); }
    };
    function timersForHarness() { return globalThis.__timers; }
    function draftTimersForHarness() { return globalThis.__draftTimers; }
  `, context);
  context.__timers = timers;
  context.__draftTimers = draftTimers;
  return context.harness;
}

async function executeMockLocalSave(harness, {
  savedAt,
  onFileWrite = async () => {},
  metadataOptions = {}
}) {
  const plans = harness.state().notes.map((note) => {
    const fixedSnapshot = structuredClone(note);
    const savedNote = applyLocalSaveSuccess(fixedSnapshot, savedAt);
    return {
      note: savedNote,
      startRevision: normalizeRevision(fixedSnapshot.revision),
      markdown: serializeLocalNote(savedNote, savedNote.body)
    };
  });
  for (const plan of plans) await onFileWrite(plan);
  const metadataResult = await harness.applyLocalSaveMetadata(plans, metadataOptions);
  return {
    changedDuringSave: harness.localSaveBoundaryChanged(
      plans,
      metadataResult.expectedRevisionsAfterMetadata,
      metadataResult.liveNotesById
    ),
    metadataResult,
    plans
  };
}

function countingLiveNoteIndexFactory(harness, counters) {
  return () => {
    counters.builds += 1;
    const index = harness.buildLocalSaveLiveNoteIndex(() => { counters.visits += 1; });
    return {
      get(noteId) {
        counters.lookups += 1;
        return index.get(noteId);
      },
      set(noteId, note) {
        counters.sets += 1;
        index.set(noteId, note);
        return this;
      }
    };
  };
}

function createMemoryLocalFs({ beforeWriteFile = async () => {}, beforeWriteJson = async () => {}, beforeDeleteConfig = async () => {}, beforeClaimWriteIntent = async () => {} } = {}) {
  const files = new Map();
  const jsonFiles = new Map();
  let writeIntent;
  let pendingExclusions = [];
  return {
    name: "mock-local-folder",
    files,
    jsonFiles,
    async queryPermission() { return "granted"; },
    async resolveWorkspaceRoot(root) { return root; },
    async ensureWorkspaceLayout(root) { return { root }; },
    async readJson(_root, path, fallback) {
      return jsonFiles.has(path) ? structuredClone(jsonFiles.get(path)) : structuredClone(fallback);
    },
    async readText(_root, path) {
      if (files.has(path)) return files.get(path);
      if (jsonFiles.has(path)) return `${JSON.stringify(jsonFiles.get(path), null, 2)}\n`;
      throw Object.assign(new Error(`not found: ${path}`), { name: "NotFoundError" });
    },
    async readFile(root, path) { return new Blob([await this.readText(root, path)]); },
    async writeFile(_root, path, content) {
      await beforeWriteFile(path, content);
      files.set(path, content);
    },
    async writeJson(_root, path, value) {
      await beforeWriteJson(path, value);
      jsonFiles.set(path, structuredClone(value));
    },
    async claimWriteIntent(_db, _storeName, owner) {
      await beforeClaimWriteIntent();
      if (writeIntent) return false;
      writeIntent = owner;
      return true;
    },
    async completeWriteIntent(_db, _storeName, owner) {
      if (writeIntent !== owner) return false;
      writeIntent = undefined;
      return true;
    },
    async putConfig() {},
    async getConfig() { return undefined; },
    async getTargetExclusions() { return { pending: [...pendingExclusions], committed: [] }; },
    async appendPendingExclusion(_db, _store, path) {
      pendingExclusions = [...new Set([...pendingExclusions, path])];
      return [...pendingExclusions];
    },
    async removePendingExclusions(db, store, paths) {
      await beforeDeleteConfig(db, store, "pendingExclusions");
      pendingExclusions = pendingExclusions.filter(path => !paths.includes(path));
      return [...pendingExclusions];
    },
    async deleteConfig(...args) { await beforeDeleteConfig(...args); }
  };
}

test("実アプリdraft mirror: 未編集AからBへの切替は同期書込みしない", () => {
  const harness = createHarness();

  harness.openNote("B");

  assert.equal(harness.state().currentId, "B");
  assert.deepEqual(harness.state().draftMirrorWrites, []);
});

test("実アプリdraft mirror: 未予約DOM変更は切替前に最新内容を強制退避する", () => {
  const harness = createHarness();
  harness.edit("A DOM", "未予約の最新本文");

  harness.openNote("B");

  assert.equal(harness.state().currentId, "B");
  assert.deepEqual(harness.state().draftMirrorWrites, [{
    id: "A",
    revision: 1,
    title: "A DOM",
    body: "未予約の最新本文",
    currentIdAtWrite: "A"
  }]);
});

test("実アプリ経路A: debounce中の切替はAのdraft mirrorを切替前に1回書き通常保存する", async () => {
  const writes = [];
  const harness = createHarness({ writer: async (snapshot) => writes.push(structuredClone(snapshot)) });
  harness.edit("A edited", "Aの入力本文");
  harness.scheduleSave();
  assert.equal(harness.state().timers, 1);
  assert.equal(harness.state().draftMirrorPendingNoteId, "A");

  harness.openNote("B");
  await harness.foundation.whenIdle("A");
  assert.equal(harness.state().currentId, "B");
  assert.equal(harness.state().body, "B0");
  assert.deepEqual(harness.state().draftMirrorWrites, [{
    id: "A",
    revision: 1,
    title: "A edited",
    body: "Aの入力本文",
    currentIdAtWrite: "A"
  }]);
  harness.runAllDraftTimersIncludingCleared();
  assert.equal(harness.state().draftMirrorWrites.length, 1);
  assert.deepEqual(writes.map(({ id, body }) => ({ id, body })), [{ id: "A", body: "Aの入力本文" }]);
});

test("実アプリ経路B/C: 保存中再編集と切替先編集を混在させない", async () => {
  const gate = deferred();
  const writes = [];
  let attempt = 0;
  const harness = createHarness({
    writer: async (snapshot) => {
      attempt += 1;
      writes.push(structuredClone(snapshot));
      if (attempt === 1) await gate.promise;
    }
  });
  harness.edit("A rev10", "A rev10");
  harness.scheduleSave();
  harness.runNextTimer();
  await Promise.resolve();

  harness.edit("A rev11", "A rev11");
  harness.scheduleSave();
  harness.openNote("B");
  harness.edit("B edited", "B edited");
  harness.scheduleSave();
  gate.resolve();
  harness.runNextTimer();
  await Promise.all([harness.foundation.whenIdle("A"), harness.foundation.whenIdle("B")]);

  const state = harness.state();
  assert.equal(state.currentId, "B");
  assert.equal(state.body, "B edited");
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.foundation.getState("B").dirty, false);
  assert.equal(writes.find((item) => item.id === "B" && item.body === "B edited")?.body, "B edited");
  assert.equal(writes.find((item) => item.id === "A" && item.body === "A rev11")?.body, "A rev11");
});

test("実アプリ経路D: タグ登録待機中に切り替えてもAをdirtyのままAとして保存する", async () => {
  const tagGate = deferred();
  const writerError = new Error("tag save failed");
  const writes = [];
  const harness = createHarness({
    ensureTags: () => tagGate.promise,
    writer: async (snapshot) => {
      writes.push(structuredClone(snapshot));
      if (snapshot.id === "A") throw writerError;
    }
  });
  const updating = harness.updateCurrentNoteTags(["tag-a"]);
  harness.openNote("B");
  tagGate.resolve();
  await assert.rejects(updating, (error) => error === writerError);

  assert.equal(writes[0].id, "A");
  assert.deepEqual(Array.from(harness.liveNote("A").tags), ["tag-a"]);
  assert.deepEqual(Array.from(harness.liveNote("B").tags), []);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.state().tagRenderIds.at(-1), "B");
  harness.openNote("A");
  assert.deepEqual(Array.from(harness.liveNote("A").tags), ["tag-a"]);
});

test("ローカル保存先変更では保存済み通常noteがdirtyにならず同じrevisionを再保存しない", async () => {
  let writeCount = 0;
  const harness = createHarness({
    noteCount: 1,
    writer: async () => { writeCount += 1; }
  });
  harness.edit("A edited", "saved before local target switch");
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");
  const savedState = harness.foundation.getState("A");

  await harness.switchLocalSaveTarget({ name: "new-target" });
  const switchedState = harness.foundation.getState("A");
  await harness.enqueueNoteSave("A");

  assert.equal(savedState.dirty, false);
  assert.equal(switchedState.dirty, false);
  assert.equal(switchedState.currentRevision, savedState.currentRevision);
  assert.equal(switchedState.lastSavedRevision, savedState.lastSavedRevision);
  assert.equal(writeCount, 1);
});

test("通常note保存中のローカル保存先変更は保存結果をstaleにせず余分なwriteを発生させない", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();
  let writeCount = 0;
  const harness = createHarness({
    noteCount: 1,
    writer: async () => {
      writeCount += 1;
      writeStarted.resolve();
      await releaseWrite.promise;
    }
  });
  harness.edit("A edited", "in-flight across local target switch");
  harness.scheduleSave();
  const saving = harness.enqueueNoteSave("A");
  await writeStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseWrite.resolve();
  const result = await saving;

  assert.equal(Object.hasOwn(result, "staleSaveTarget"), false);
  assert.equal(Object.hasOwn(result.request, "saveTargetGeneration"), false);
  assert.equal(writeCount, 1);
  assert.equal(harness.foundation.getState("A").dirty, false);
});

test("Codex保存中のローカル保存先変更はstale・retryを発生させずメモリへ反映する", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();
  let writeCount = 0;
  const harness = createHarness({ noteCount: 1 });
  const codexChat = { threadId: "thread-local-switch", title: "Local switch", lastUsedAt: 10 };
  const saving = harness.saveCodexThread("A", codexChat, async () => {
    writeCount += 1;
    writeStarted.resolve();
    await releaseWrite.promise;
  });
  await writeStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseWrite.resolve();
  const result = await saving;

  assert.equal(Object.hasOwn(result, "staleSaveTarget"), false);
  assert.equal(Object.hasOwn(result.request, "saveTargetGeneration"), false);
  assert.equal(writeCount, 1);
  assert.deepEqual(harness.liveNote("A").codexChat, codexChat);
  assert.deepEqual((await harness.storedNotes())[0].codexChat, codexChat);
});

test("atomic batch中のローカル保存先変更は通常どおり1回で完了して結果を適用する", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();
  let batchWriteCount = 0;
  const harness = createHarness({
    noteCount: 1,
    writer: async (_value, options) => {
      if (!options?.batch) return;
      batchWriteCount += 1;
      writeStarted.resolve();
      await releaseWrite.promise;
    }
  });
  const saving = harness.mutateNotesAtomically(["A"], (note) => { note.isFlagged = true; });
  await writeStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseWrite.resolve();
  const results = await saving;

  assert.equal(batchWriteCount, 1);
  assert.equal(Object.hasOwn(results[0], "staleSaveTarget"), false);
  assert.equal(Object.hasOwn(results[0].request, "saveTargetGeneration"), false);
  assert.equal(results[0].state.dirty, false);
  assert.equal(harness.liveNote("A").isFlagged, true);
  assert.equal((await harness.storedNotes())[0].isFlagged, true);
});

test("通常note更新経路は共通mutationまたは排他入口へ接続されている", () => {
  const noteSaveFoundationSource = sourceBetween("const noteSaveFoundation", "const codexThreadSaveCoordinator");
  const paths = [
    ["function scheduleSave", "function captureUndoSnapshot", "enqueueNoteSave"],
    ["async function updateCurrentNoteTags", "function setNoteTagStatus", "enqueueNoteSave"],
    ["async function toggleCurrentNoteFlag", "function notifyPermanentDelete", "enqueueNoteSave"],
    ["async function resetFontSettings", "async function renderStorageStatus", "mutateNotesAtomically"],
    ["async function moveMemosToCollection", "async function moveMemosToTrash", "mutateNotesAtomically"],
    ["async function moveMemosToTrash", "async function restoreMemos", "mutateNotesAtomically"],
    ["async function restoreMemos", "async function permanentlyDeleteMemos", "mutateNotesAtomically"],
    ["async function permanentlyDeleteMemos", "async function deleteCollectionSafely", "runTerminalDelete"],
    ["async function deleteCollectionSafely", "function openMemoMoveDialog", "mutateNotesAtomically"],
    ["async function deleteCurrentNote", "function showDeleteUndoMessage", "mutateNotesAtomically"],
    ["async function restoreDeletedNote", "function clearDeleteUndoMessage", "mutateNotesAtomically"]
  ];
  paths.forEach(([start, end, expected]) => assert.match(sourceBetween(start, end), new RegExp(expected)));
  assert.match(sourceBetween("async function saveFontSettings", "async function resetFontSettings"), /enqueueNoteSave\(note\.id\)/);
  assert.match(sourceBetween("const saveExplanationCollapsedState", "function hydrateExplanationCards"), /enqueueNoteSave\(note\.id\)/);
  assert.match(sourceBetween("function saveExplanationFromDialog", "function deleteExplanation"), /enqueueNoteSave\(note\.id\)/);
  assert.match(sourceBetween("function deleteExplanation", "// ここから下は、画面操作と処理を結びつけるイベント設定です。"), /enqueueNoteSave\(note\.id\)/);
  assert.match(sourceBetween("async function enqueueCodexThreadSave", "function applyCodexThreadSaveResult"), /codexThreadSaveCoordinator\.enqueue/);
  assert.match(noteSaveFoundationSource, /runExclusive\(\[snapshot\.noteId\]/);
  assert.match(noteSaveFoundationSource, /putCodexThreadSnapshot\(snapshot\)/);
  assert.match(noteSaveFoundationSource, /writeSnapshot\s*:\s*\(\s*snapshot\s*,\s*request\s*\)\s*=>\s*isCodexThreadSaveRequest\s*\(\s*request\s*\)\s*\?[\s\S]*?noteSaveFoundation\.runExclusive\s*\([\s\S]*?\)\s*:\s*putNote\s*\(\s*snapshot\s*,\s*\{\s*preserveStoredCodexThread\s*:\s*true, expectedBase: noteSaveBases\.get\(snapshot\.id\),[\s\S]*?conflictRequestId: noteConflictAttemptId\(snapshot\)/);
});

test("本文保存中のCodex更新とタグ更新は同一メモで直列化され、各フィールドを維持する", async () => {
  const firstWriteStarted = deferred();
  const firstWriteGate = deferred();
  let writeCount = 0;
  const harness = createHarness({
    writer: async () => {
      writeCount += 1;
      if (writeCount === 1) {
        firstWriteStarted.resolve();
        await firstWriteGate.promise;
      }
    }
  });

  harness.edit("A edited", "A body edited");
  harness.scheduleSave();
  harness.runNextTimer();
  await firstWriteStarted.promise;

  const codexChat = { threadId: "thread-a", title: "Thread A", lastUsedAt: 10 };
  const codexSaving = harness.saveCodexThread("A", codexChat);
  const tagSaving = harness.updateCurrentNoteTags(["tag-a"]);

  firstWriteGate.resolve();
  await Promise.all([codexSaving, tagSaving]);
  await harness.foundation.whenIdle("A");

  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.body, "A body edited");
  assert.deepEqual(Array.from(stored.tags), ["tag-a"]);
  assert.deepEqual(stored.codexChat, codexChat);
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.deepEqual(harness.liveNote("A").codexChat, codexChat);
});

test("ローカルmetadataのlive索引はbatchごとに1回だけ構築され、200件から400件で走査・参照が正確に2倍になる", async () => {
  async function measure(noteCount) {
    const counters = { builds: 0, visits: 0, lookups: 0, sets: 0 };
    const harness = createHarness({ noteCount });
    const result = await executeMockLocalSave(harness, {
      savedAt: "2026-08-24T00:00:00.000Z",
      metadataOptions: { liveNoteIndexFactory: countingLiveNoteIndexFactory(harness, counters) }
    });
    assert.equal(result.changedDuringSave, false);
    return counters;
  }

  const count200 = await measure(200);
  const count400 = await measure(400);
  assert.deepEqual(count200, { builds: 1, visits: 200, lookups: 800, sets: 200 });
  assert.deepEqual(count400, { builds: 1, visits: 400, lookups: 1600, sets: 400 });
});

test("実performLocalWorkspaceSaveは固定snapshotをMarkdown・manifest・syncへ書き、metadataを原子的に保存済みにする", async () => {
  const localFs = createMemoryLocalFs();
  const metadataBatchSizes = [];
  const harness = createHarness({
    noteCount: 2,
    localFsDriver: localFs,
    writer: async (value, options) => {
      if (options?.batch) metadataBatchSizes.push(value.length);
    }
  });
  harness.addLocalPendingExclusion("removed-note");

  assert.equal(await harness.performLocalWorkspaceSave("actual-success"), true);

  const syncState = localFs.jsonFiles.get("sync-state.json");
  const aMarkdown = localFs.files.get(`notes/${syncState.notes.A.fileName}`);
  const manifest = JSON.parse(localFs.files.get("manifest.json"));
  const storedNotes = await harness.storedNotes();
  assert.match(aMarkdown, /A0/);
  assert.equal(syncState.notes.A.hash, contentHash(aMarkdown));
  assert.equal(manifest.savedAt, syncState.savedAt);
  assert.equal(manifest.notesCount, 2);
  assert.deepEqual(metadataBatchSizes, [2]);
  assert.equal(storedNotes.every((note) => note.localSavedAt === syncState.savedAt && note.revision === 1), true);
  storedNotes.forEach((note) => {
    assert.equal(harness.foundation.getState(note.id).lastSavedRevision, 1);
    assert.equal(harness.foundation.getState(note.id).dirty, false);
  });
  const state = harness.state();
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "saved"]);
  assert.equal(state.localSaveState.pendingChanges, false);
  assert.equal(state.localSyncState.savedAt, syncState.savedAt);
  assert.deepEqual(Array.from(state.localPendingExclusions), []);
  assert.equal(state.consoleLogs.some(([message]) => message === "Local workspace saved"), true);
  assert.equal(state.renderListCount, 1);
  assert.equal(state.invalidateTermRelationIndexCount, 0);
});

test("metadata transaction直前の保存先変更は旧local metadataをIndexedDBへ確定しない", async () => {
  const transactionReady = deferred();
  const releaseTransaction = deferred();
  let metadataWrites = 0;
  const oldTarget = createMemoryLocalFs();
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: oldTarget,
    writer: async (_value, options) => { if (options?.batch) metadataWrites += 1; }
  });

  harness.setBeforeLocalSaveMetadataTransaction(async () => {
    transactionReady.resolve();
    await releaseTransaction.promise;
  });
  const saving = harness.performLocalWorkspaceSave("stale-before-metadata-transaction");
  await transactionReady.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseTransaction.resolve();

  assert.equal(await saving, false);
  const storedNote = (await harness.storedNotes())[0];
  const state = harness.state();
  assert.equal(storedNote.localCreatedAt, undefined);
  assert.equal(storedNote.localSavedAt, undefined);
  assert.equal(metadataWrites, 0);
  assert.equal(state.localSaveState.status, "pending");
  assert.equal(state.localSaveState.lastSuccessAt, null);
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "pending"]);
});

test("metadata transaction直前hook中に保存先が変わらなければlocal metadataと成功状態を確定する", async () => {
  const transactionReady = deferred();
  const releaseTransaction = deferred();
  let metadataWrites = 0;
  const localFs = createMemoryLocalFs();
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: localFs,
    writer: async (_value, options) => { if (options?.batch) metadataWrites += 1; }
  });

  harness.setBeforeLocalSaveMetadataTransaction(async () => {
    transactionReady.resolve();
    await releaseTransaction.promise;
  });
  const saving = harness.performLocalWorkspaceSave("current-before-metadata-transaction");
  await transactionReady.promise;
  releaseTransaction.resolve();

  assert.equal(await saving, true);
  const storedNote = (await harness.storedNotes())[0];
  const state = harness.state();
  assert.equal(metadataWrites, 1);
  assert.equal(typeof storedNote.localCreatedAt, "string");
  assert.equal(typeof storedNote.localSavedAt, "string");
  assert.equal(state.localSaveState.status, "saved");
  assert.equal(state.localSaveState.lastSuccessAt, storedNote.localSavedAt);
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "saved"]);
});

test("note lock待機中の保存先変更はwriter前検証で旧metadata batchを正常中止する", async () => {
  const singleWriteStarted = deferred();
  const releaseSingleWrite = deferred();
  const metadataPreparationReached = deferred();
  let metadataWrites = 0;
  const oldTarget = createMemoryLocalFs();
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: oldTarget,
    writer: async (_value, options) => {
      if (options?.batch) {
        metadataWrites += 1;
        return;
      }
      singleWriteStarted.resolve();
      await releaseSingleWrite.promise;
    }
  });
  harness.edit("A normal save", "通常保存がlockを保持");
  harness.scheduleSave();
  harness.runNextTimer();
  await singleWriteStarted.promise;
  harness.setBeforeLocalSaveMetadataTransaction(async () => { metadataPreparationReached.resolve(); });

  const saving = harness.performLocalWorkspaceSave("stale-while-waiting-for-note-lock");
  await metadataPreparationReached.promise;
  for (let attempt = 0; attempt < 20 && harness.foundation.getState("A").currentRevision < 2; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(harness.foundation.getState("A").currentRevision, 2);
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseSingleWrite.resolve();

  assert.equal(await saving, false);
  const idleState = await harness.foundation.whenIdle("A");
  const storedNote = (await harness.storedNotes())[0];
  const state = harness.state();
  assert.equal(metadataWrites, 0);
  assert.equal(storedNote.localCreatedAt, undefined);
  assert.equal(storedNote.localSavedAt, undefined);
  assert.equal(idleState.currentRevision, 1);
  assert.equal(idleState.lastSavedRevision, 1);
  assert.equal(idleState.dirty, false);
  assert.equal(idleState.status, "saved");
  assert.equal(idleState.lastError, null);
  assert.equal(state.saveStatuses.includes("error"), false);
  assert.equal(state.localSaveState.status, "pending");
  assert.equal(state.localSaveState.lastSuccessAt, null);
});

test("pendingExclusions削除待機中の保存先変更はawait後に旧成功のstate確定を止める", async () => {
  const deleteConfigStarted = deferred();
  const releaseDeleteConfig = deferred();
  let metadataWrites = 0;
  const oldTarget = createMemoryLocalFs({
    beforeDeleteConfig: async (_db, _storeName, key) => {
      if (key !== "pendingExclusions") return;
      deleteConfigStarted.resolve();
      await releaseDeleteConfig.promise;
    }
  });
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: oldTarget,
    writer: async (_value, options) => { if (options?.batch) metadataWrites += 1; }
  });
  harness.addLocalPendingExclusion("old-target-exclusion");

  const saving = harness.performLocalWorkspaceSave("stale-during-pending-exclusions-delete");
  await deleteConfigStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  harness.addLocalPendingExclusion("new-target-exclusion");
  releaseDeleteConfig.resolve();

  assert.equal(await saving, false);
  const storedNote = (await harness.storedNotes())[0];
  const state = harness.state();
  assert.equal(metadataWrites, 1);
  assert.equal(typeof storedNote.localCreatedAt, "string");
  assert.equal(typeof storedNote.localSavedAt, "string");
  assert.deepEqual(Object.keys(state.localSyncState.notes), []);
  assert.deepEqual(Array.from(state.localPendingExclusions), ["old-target-exclusion", "new-target-exclusion"]);
  assert.equal(state.localSaveState.status, "pending");
  assert.equal(state.localSaveState.lastSuccessAt, null);
  assert.equal(state.consoleLogs.some(([message]) => message === "Local workspace saved"), false);
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "pending"]);
});

test("実performLocalWorkspaceSaveは保存中の保存先変更後に旧成功を現在stateとmetadataへ確定しない", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();
  let blocked = false;
  let metadataWrites = 0;
  const oldTarget = createMemoryLocalFs({
    beforeWriteFile: async (path) => {
      if (blocked || !path.startsWith("notes/")) return;
      blocked = true;
      writeStarted.resolve();
      await releaseWrite.promise;
    }
  });
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: oldTarget,
    writer: async (_value, options) => { if (options?.batch) metadataWrites += 1; }
  });

  const saving = harness.performLocalWorkspaceSave("old-target-success");
  await writeStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseWrite.resolve();
  assert.equal(await saving, false);

  const state = harness.state();
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "pending"]);
  assert.equal(state.localSaveState.status, "pending");
  assert.equal(state.localSaveState.lastSuccessAt, null);
  assert.equal(metadataWrites, 0);
  assert.equal((await harness.storedNotes())[0].localSavedAt, undefined);
});

test("実performLocalWorkspaceSaveは旧保存先の失敗をrejectするが新保存先を失敗stateにしない", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();
  const oldError = new Error("old target in-flight file write failed");
  let blocked = false;
  const oldTarget = createMemoryLocalFs({
    beforeWriteFile: async (path) => {
      if (blocked || !path.startsWith("notes/")) return;
      blocked = true;
      writeStarted.resolve();
      await releaseWrite.promise;
      // Fault occurs in the already-started write, not a later step which is
      // intentionally fenced after a target change.
      throw oldError;
    }
  });
  const harness = createHarness({ noteCount: 1, localFsDriver: oldTarget });

  const saving = harness.performLocalWorkspaceSave("old-target-failure");
  await writeStarted.promise;
  await harness.switchLocalSaveTarget({ name: "new-target" });
  releaseWrite.resolve();
  await assert.rejects(saving, (error) => error === oldError);

  const state = harness.state();
  assert.deepEqual(Array.from(state.localSaveStatusHistory), ["saving", "pending"]);
  assert.equal(state.localSaveState.status, "pending");
  assert.equal(state.localSaveState.errorMessage, "");
  assert.equal((await harness.storedNotes())[0].localSavedAt, undefined);
});

test("実performLocalWorkspaceSaveのファイル待機中編集は固定snapshotへ混ぜずlive revisionとchange versionでpendingに戻す", async () => {
  const noteWriteStarted = deferred();
  const releaseNoteWrite = deferred();
  let blocked = false;
  const localFs = createMemoryLocalFs({
    beforeWriteFile: async (path) => {
      if (blocked || !path.startsWith("notes/")) return;
      blocked = true;
      noteWriteStarted.resolve();
      await releaseNoteWrite.promise;
    }
  });
  const metadataBatchSizes = [];
  const harness = createHarness({
    noteCount: 2,
    localFsDriver: localFs,
    writer: async (value, options) => {
      if (options?.batch) metadataBatchSizes.push(value.length);
    }
  });

  const saving = harness.performLocalWorkspaceSave("actual-concurrent-edit");
  await noteWriteStarted.promise;
  harness.edit("A late", "A late body [[late-term]]");
  harness.scheduleSave();
  harness.bumpLocalWorkspaceChangeVersion();
  releaseNoteWrite.resolve();
  assert.equal(await saving, true);

  const syncState = localFs.jsonFiles.get("sync-state.json");
  const aMarkdown = localFs.files.get(`notes/${syncState.notes.A.fileName}`);
  assert.match(aMarkdown, /A0/);
  assert.doesNotMatch(aMarkdown, /late-term/);
  assert.equal(syncState.notes.A.hash, contentHash(aMarkdown));
  assert.deepEqual(metadataBatchSizes, [1]);
  assert.equal(harness.liveNote("A").body, "A late body [[late-term]]");
  assert.equal(harness.liveNote("A").revision, 1);
  assert.equal(harness.liveNote("A").localSavedAt, undefined);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.foundation.getState("B").lastSavedRevision, 1);
  assert.equal(harness.state().localWorkspaceChangeVersion, 1);
  assert.equal(harness.state().localSaveState.status, "pending");
  assert.equal(harness.state().localSaveState.pendingChanges, true);

  harness.runNextTimer();
  await harness.foundation.whenIdle("A");
  assert.equal(harness.liveNote("A").body, "A late body [[late-term]]");
  assert.equal(harness.foundation.getState("A").lastSavedRevision, 1);
  assert.equal(harness.foundation.getState("A").dirty, false);
});

test("実performLocalWorkspaceSaveのmetadata transaction失敗はdraft・dirtyを保ち保存中からerrorへ遷移する", async () => {
  const metadataStarted = deferred();
  const releaseMetadata = deferred();
  const metadataError = new Error("actual metadata transaction aborted");
  const localFs = createMemoryLocalFs();
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: localFs,
    writer: async (_value, options) => {
      if (!options?.batch) return;
      metadataStarted.resolve();
      await releaseMetadata.promise;
      throw metadataError;
    }
  });

  const saving = harness.performLocalWorkspaceSave("actual-metadata-failure");
  await metadataStarted.promise;
  harness.edit("A after files", "A draft survives");
  harness.scheduleSave();
  releaseMetadata.resolve();
  await assert.rejects(saving, (error) => error === metadataError);

  assert.equal(harness.liveNote("A").body, "A draft survives");
  assert.equal(harness.liveNote("A").localSavedAt, undefined);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.state().timers, 1);
  const syncState = localFs.jsonFiles.get("sync-state.json");
  const aMarkdown = localFs.files.get(`notes/${syncState.notes.A.fileName}`);
  assert.equal(syncState.notes.A.hash, contentHash(aMarkdown));
  assert.deepEqual(Array.from(harness.state().localSaveStatusHistory), ["saving", "error"]);
  assert.equal(harness.state().localSaveState.status, "error");
  assert.equal(harness.state().renderListCount, 0);
});

test("実performLocalWorkspaceSaveはファイル待機中にtombstone化されたメモのmetadata書込みを拒否して復活させない", async () => {
  const noteWriteStarted = deferred();
  const releaseNoteWrite = deferred();
  let blocked = false;
  let metadataWrites = 0;
  const localFs = createMemoryLocalFs({
    beforeWriteFile: async (path) => {
      if (blocked || !path.startsWith("notes/")) return;
      blocked = true;
      noteWriteStarted.resolve();
      await releaseNoteWrite.promise;
    }
  });
  const harness = createHarness({
    noteCount: 1,
    localFsDriver: localFs,
    writer: async (_value, options) => { if (options?.batch) metadataWrites += 1; }
  });

  const saving = harness.performLocalWorkspaceSave("actual-tombstone");
  await noteWriteStarted.promise;
  const tombstone = { deletionId: "delete-during-local-save", deletedAt: "2026-08-24T03:00:00.000Z" };
  harness.foundation.finishPermanentDeletion(["A"], tombstone);
  releaseNoteWrite.resolve();
  await assert.rejects(saving, (error) => error?.code === "NOTE_PERMANENTLY_DELETED" && error?.noteId === "A");

  assert.equal(metadataWrites, 0);
  assert.equal(harness.foundation.isTerminal("A"), true);
  assert.equal(harness.foundation.terminalError("A")?.tombstone?.deletionId, tombstone.deletionId);
  assert.equal((await harness.storedNotes())[0].localSavedAt, undefined);
  assert.equal(harness.state().localSaveState.status, "error");
  assert.equal(harness.state().localSaveStatusHistory.at(-1), "error");
});

test("ローカル保存メタデータ200件のbatchは一覧を1回だけ更新し語句索引を無効化しない", async () => {
  const batchOptions = [];
  const harness = createHarness({
    noteCount: 200,
    writer: async (_value, options) => { if (options?.batch) batchOptions.push(options); }
  });

  const localSave = await executeMockLocalSave(harness, { savedAt: "2026-08-24T00:01:00.000Z" });

  const state = harness.state();
  assert.equal(localSave.changedDuringSave, false);
  assert.equal(localSave.metadataResult.results.length, 200);
  assert.deepEqual(batchOptions.map(({ markLocalPending }) => markLocalPending), [false]);
  assert.equal(state.renderListCount, 1);
  assert.equal(state.renderAllCount, 0);
  assert.equal(state.invalidateTermRelationIndexCount, 0);
  assert.equal(state.notes.length, 200);
  state.notes.forEach((note) => {
    assert.equal(note.localSavedAt, "2026-08-24T00:01:00.000Z");
    assert.equal(note.revision, 1);
    assert.equal(harness.foundation.getState(note.id).lastSavedRevision, 1);
    assert.equal(harness.foundation.getState(note.id).dirty, false);
  });
});

test("ローカル書込み待ち中のA→B編集をmetadataへ混ぜず、予約保存とpending状態を維持する", async () => {
  const fileWriteStarted = deferred();
  const releaseFileWrite = deferred();
  const markdownFiles = new Map();
  const browserWrites = [];
  const harness = createHarness({
    noteCount: 1,
    writer: async (value, options) => {
      if (!options?.batch) browserWrites.push(structuredClone(value));
    }
  });
  let firstFile = true;
  let localState = transitionLocalSaveState(createLocalSaveState({ status: "pending", pendingChanges: true }), "saving");
  const firstSave = executeMockLocalSave(harness, {
    savedAt: "2026-08-24T00:01:00.000Z",
    onFileWrite: async (plan) => {
      markdownFiles.set(plan.note.id, plan.markdown);
      if (!firstFile) return;
      firstFile = false;
      fileWriteStarted.resolve();
      await releaseFileWrite.promise;
    }
  });
  await fileWriteStarted.promise;

  harness.edit("A edited", "B [[late-term]]");
  harness.scheduleSave();
  assert.equal(harness.state().timers, 1);
  releaseFileWrite.resolve();
  const firstResult = await firstSave;
  localState = transitionLocalSaveState(localState, firstResult.changedDuringSave ? "pending" : "saved", {
    lastSuccessAt: "2026-08-24T00:01:00.000Z",
    pendingChanges: firstResult.changedDuringSave
  });

  assert.match(markdownFiles.get("A"), /A0/);
  assert.doesNotMatch(markdownFiles.get("A"), /late-term/);
  assert.equal(firstResult.metadataResult.results.some(({ request }) => request.noteId === "A"), false);
  assert.equal(harness.liveNote("A").body, "B [[late-term]]");
  assert.equal(harness.liveNote("A").localSavedAt, undefined);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.state().timers, 1);
  assert.equal(harness.state().renderListCount, 1);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 0);
  assert.equal(localState.status, "pending");
  assert.equal(localState.pendingChanges, true);

  harness.runNextTimer();
  await harness.foundation.whenIdle("A");
  assert.equal(browserWrites.at(-1).body, "B [[late-term]]");
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 1);

  const secondFiles = new Map();
  localState = transitionLocalSaveState(localState, "saving");
  const secondResult = await executeMockLocalSave(harness, {
    savedAt: "2026-08-24T00:02:00.000Z",
    onFileWrite: async (plan) => secondFiles.set(plan.note.id, plan.markdown)
  });
  localState = transitionLocalSaveState(localState, secondResult.changedDuringSave ? "pending" : "saved", {
    lastSuccessAt: "2026-08-24T00:02:00.000Z",
    pendingChanges: secondResult.changedDuringSave
  });
  assert.match(secondFiles.get("A"), /B \[\[late-term\]\]/);
  assert.equal(secondResult.changedDuringSave, false);
  assert.equal(localState.status, "saved");
});

test("metadata transaction待ち中の再編集もローカル日時へ合流させずpendingに戻す", async () => {
  const metadataWriteStarted = deferred();
  const releaseMetadataWrite = deferred();
  const harness = createHarness({
    writer: async (_value, options) => {
      if (!options?.batch) return;
      metadataWriteStarted.resolve();
      await releaseMetadataWrite.promise;
    }
  });
  const saving = executeMockLocalSave(harness, { savedAt: "2026-08-24T00:03:00.000Z" });
  await metadataWriteStarted.promise;
  harness.edit("A during metadata", "B during metadata");
  harness.scheduleSave();
  releaseMetadataWrite.resolve();
  const result = await saving;

  assert.equal(result.changedDuringSave, true);
  assert.equal(harness.liveNote("A").body, "B during metadata");
  assert.equal(harness.liveNote("A").localSavedAt, undefined);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.state().timers, 1);
  assert.equal(harness.state().renderListCount, 1);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 0);
});

test("200件中1件をローカル書込み中に編集するとmetadataは199件だけを線形更新する", async () => {
  const fileWriteStarted = deferred();
  const releaseFileWrite = deferred();
  const metadataBatchSizes = [];
  const harness = createHarness({
    noteCount: 200,
    writer: async (value, options) => {
      if (options?.batch) metadataBatchSizes.push(value.length);
    }
  });
  let firstFile = true;
  const saving = executeMockLocalSave(harness, {
    savedAt: "2026-08-24T01:00:00.000Z",
    onFileWrite: async () => {
      if (!firstFile) return;
      firstFile = false;
      fileWriteStarted.resolve();
      await releaseFileWrite.promise;
    }
  });
  await fileWriteStarted.promise;
  harness.edit("A late", "A late body");
  harness.scheduleSave();
  releaseFileWrite.resolve();
  const result = await saving;

  const state = harness.state();
  assert.equal(result.changedDuringSave, true);
  assert.equal(result.metadataResult.results.length, 199);
  assert.deepEqual(metadataBatchSizes, [199]);
  assert.equal(state.notes.filter((note) => note.localSavedAt === "2026-08-24T01:00:00.000Z").length, 199);
  assert.equal(harness.liveNote("A").body, "A late body");
  assert.equal(harness.liveNote("A").localSavedAt, undefined);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(state.timers, 1);
  assert.equal(state.renderListCount, 1);
  assert.equal(state.renderAllCount, 0);
  assert.equal(state.invalidateTermRelationIndexCount, 0);
});

test("ローカルmetadata transaction失敗と後続通常保存失敗でもdraft・予約・dirtyを保持する", async () => {
  const metadataError = new Error("local metadata transaction aborted");
  const normalError = new Error("late normal save failed");
  let failNormalOnce = true;
  const harness = createHarness({
    writer: async (_value, options) => {
      if (options?.batch) throw metadataError;
      if (failNormalOnce) {
        failNormalOnce = false;
        throw normalError;
      }
    }
  });
  const fileWriteStarted = deferred();
  const releaseFileWrite = deferred();
  let firstFile = true;
  const saving = executeMockLocalSave(harness, {
    savedAt: "2026-08-24T02:00:00.000Z",
    onFileWrite: async () => {
      if (!firstFile) return;
      firstFile = false;
      fileWriteStarted.resolve();
      await releaseFileWrite.promise;
    }
  });
  await fileWriteStarted.promise;
  harness.edit("A late", "A late survives");
  harness.scheduleSave();
  releaseFileWrite.resolve();
  await assert.rejects(saving, (error) => error === metadataError);

  assert.equal(harness.liveNote("A").body, "A late survives");
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.state().timers, 1);
  assert.equal(harness.state().renderListCount, 0);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 0);

  harness.runNextTimer();
  const failedState = await harness.foundation.whenIdle("A");
  assert.equal(failedState.status, "error");
  assert.equal(failedState.dirty, true);
  assert.equal(harness.liveNote("A").body, "A late survives");
  await harness.enqueueNoteSave("A");
  assert.equal(harness.foundation.getState("A").dirty, false);
});

test("索引無効化を省略するbatchはlocal日時以外の変更をtransaction前に拒否する", async () => {
  let writeCount = 0;
  const harness = createHarness({ writer: async () => { writeCount += 1; } });
  await assert.rejects(harness.mutateNotesAtomically(["A"], (note) => {
    note.body = "unexpected [[term]]";
  }, undefined, {
    allowedChangedFields: ["localCreatedAt", "localSavedAt"],
    invalidateTermRelations: false,
    render: "list"
  }), /disallowed field: body/);
  assert.equal(writeCount, 0);
  assert.equal(harness.liveNote("A").body, "A0");
  assert.equal(harness.liveNote("A").revision, 0);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 0);
});

test("本文を含む200件batchは現在メモと背景メモを反映し索引・全体描画を各1回に集約する", async () => {
  const harness = createHarness({ noteCount: 200 });
  const noteIds = harness.noteIds();

  await harness.mutateNotesAtomically(noteIds, (note) => {
    note.body = `${note.id} updated [[term]]`;
  });

  const state = harness.state();
  assert.equal(state.renderAllCount, 1);
  assert.equal(state.renderListCount, 0);
  assert.equal(state.invalidateTermRelationIndexCount, 1);
  assert.equal(state.notes.every((note) => note.body === `${note.id} updated [[term]]`), true);
  assert.equal(harness.liveNote("A").body, "A updated [[term]]");
  assert.equal(harness.liveNote("N200").body, "N200 updated [[term]]");
});

test("本文入力ではリンクを解析せず保存成功時に変更前本文と最新本文を比較する", async () => {
  const harness = createHarness();
  harness.edit("A", "A0 [[B]]");
  harness.scheduleSave();

  assert.equal(harness.state().extractLinksCount, 0);
  assert.equal(harness.state().lastDiscovery, "");

  harness.runNextTimer();
  await harness.foundation.whenIdle("A");

  assert.equal(harness.state().extractLinksCount, 2);
  assert.equal(harness.state().lastDiscovery, "discovered");
});

test("未反映の通常1件保存は派生UIを補完し保存成功専用UIだけを更新する", async () => {
  const harness = createHarness();
  harness.edit("A saved", "通常保存本文");
  harness.scheduleSave();
  harness.runNextTimer();
  await harness.foundation.whenIdle("A");

  const state = harness.state();
  assert.equal(state.renderAllCount, 0);
  assert.equal(state.renderListCount, 0);
  assert.equal(state.invalidateTermRelationIndexCount, 1);
  assert.equal(state.memoListRenderCount, 1);
  assert.equal(state.previewRenderCount, 1);
  assert.equal(state.relatedRenderCount, 1);
  assert.equal(state.textStatsRenderCount, 1);
  assert.equal(state.tableEditorsRenderCount, 1);
  assert.equal(state.geometryEditorsRenderCount, 1);
  assert.equal(state.aiTargetRenderCount, 1);
  assert.equal(state.collectionExplorerRenderCount, 0);
  assert.equal(state.tagPanelRenderCount, 0);
  assert.equal(state.saveMetaRenderCount, 1);
  assert.equal(state.saveDiscoveryRenderCount, 1);
  assert.equal(state.saveLinkStatsRenderCount, 1);
  assert.equal(state.saveCodexNotificationCount, 1);
  assert.equal(state.saveStatuses.includes("saving"), true);
  assert.equal(state.saveStatuses.at(-1), "saved");
  assert.equal(harness.liveNote("A").body, "通常保存本文");
  assert.equal(harness.foundation.getState("A").dirty, false);
});

test("同じnoteId・revisionの派生UI反映後は保存成功UIだけを更新して重い描画を省く", async () => {
  const scheduled = [];
  const typingDerivedUiScheduler = {
    schedule(noteId, revision) { scheduled.push({ noteId, revision }); },
    scheduleAuxiliary(noteId, revision) { scheduled.push({ noteId, revision, type: "auxiliary" }); },
    cancelNote() {},
    markRendered() {},
    requiredDerivedUiAfterSave(noteId, revision) {
      return scheduled.some((request) => request.noteId === noteId && request.revision === revision)
        ? null
        : "full";
    }
  };
  const harness = createHarness({ typingDerivedUiScheduler });
  harness.edit("A", "派生UI反映済み本文");
  harness.scheduleSave();
  const scheduledRevision = scheduled[0].revision;
  harness.runNextTimer();
  await harness.foundation.whenIdle("A");

  const state = harness.state();
  assert.deepEqual(scheduled, [{ noteId: "A", revision: scheduledRevision }]);
  assert.deepEqual(state.renderAllOptions, []);
  assert.equal(state.renderAllCount, 0);
  assert.equal(state.typingDerivedRenderCount, 0);
  assert.equal(state.invalidateTermRelationIndexCount, 0);
  assert.equal(state.collectionExplorerRenderCount, 0);
  assert.equal(state.collectionTitleUpdateCount, 0);
  assert.equal(state.tagPanelRenderCount, 0);
  assert.equal(state.saveMetaRenderCount, 1);
  assert.equal(state.saveDiscoveryRenderCount, 1);
  assert.equal(state.saveLinkStatsRenderCount, 1);
  assert.equal(state.saveCodexNotificationCount, 1);
  assert.equal(state.saveStatuses.includes("saving"), true);
  assert.equal(state.saveStatuses.at(-1), "saved");
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.liveNote("A").revision, scheduledRevision);
  assert.equal(harness.liveNote("A").updatedAt > 1, true);
});

test("タイトル変更はコレクション内の表示名だけを1回更新する", async () => {
  const scheduled = [];
  const typingDerivedUiScheduler = {
    schedule(noteId, revision) { scheduled.push({ noteId, revision }); },
    scheduleAuxiliary() {},
    cancelNote() {},
    markRendered() {},
    requiredDerivedUiAfterSave(noteId, revision) {
      return scheduled.some((request) => request.noteId === noteId && request.revision === revision)
        ? null
        : "full";
    }
  };
  const harness = createHarness({ typingDerivedUiScheduler });
  harness.edit("A renamed", "A0");
  harness.scheduleSave();
  harness.runNextTimer();
  await harness.foundation.whenIdle("A");

  const state = harness.state();
  assert.equal(harness.liveNote("A").title, "A renamed");
  assert.equal(state.collectionTitleUpdateCount, 1);
  assert.equal(state.collectionExplorerRenderCount, 0);
  assert.equal(state.tagPanelRenderCount, 0);
});

test("一意解決済みメモリンクは複数参照元・自己リンクを題名変更と同じatomic batchで保存し連続改名へ追従する", async () => {
  const writes = [];
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "自己 [[* メモB]]", revision: 0, updatedAt: 1, bodyUpdatedAt: 1 },
      { id: "B", title: "参照元1", body: "[[* メモB]] と [[*   メモB  ]]", revision: 0, updatedAt: 1, bodyUpdatedAt: 1 },
      { id: "C", title: "参照元2", body: "通常のメモB [[メモB]] [[* メモB]]", revision: 0, updatedAt: 1, bodyUpdatedAt: 1 }
    ],
    writer: async (value, options) => { writes.push({ value: structuredClone(value), batch: Boolean(options?.batch) }); }
  });

  harness.edit("メモC", "自己 [[* メモB]]");
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");
  let stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(writes.length, 1);
  assert.equal(Array.isArray(writes[0].value), true);
  assert.equal(writes[0].value.length, 3);
  assert.equal(stored.get("A").title, "メモC");
  assert.equal(stored.get("A").body, "自己 [[* メモC]]");
  assert.equal(stored.get("B").body, "[[* メモC]] と [[*   メモC  ]]");
  assert.equal(stored.get("C").body, "通常のメモB [[メモB]] [[* メモC]]");
  assert.equal(stored.get("A").revision, 2);
  assert.equal(stored.get("B").revision, 1);
  assert.equal(stored.get("C").revision, 1);
  assert.equal(harness.state().body, "自己 [[* メモC]]");
  let targetState = harness.foundation.getState("A");
  assert.equal(targetState.currentRevision, stored.get("A").revision);
  assert.equal(targetState.lastSavedRevision, stored.get("A").revision);
  assert.equal(targetState.dirty, false);
  assert.equal(targetState.status, "saved");
  assert.equal(harness.liveNote("A").revision, stored.get("A").revision);
  assert.equal(harness.state().drafts.some((note) => note.id === "A"), false);

  harness.edit("メモC", "自己 [[* メモC]]追記");
  harness.scheduleSave();
  harness.runNextTimer();
  await harness.foundation.whenIdle("A");
  stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  targetState = harness.foundation.getState("A");
  assert.equal(stored.get("A").body, "自己 [[* メモC]]追記");
  assert.equal(targetState.currentRevision, targetState.lastSavedRevision);
  assert.equal(harness.liveNote("A").revision, stored.get("A").revision);

  harness.edit("メモD", "自己 [[* メモC]]");
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");
  stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(stored.get("A").body, "自己 [[* メモD]]");
  assert.equal(stored.get("B").body, "[[* メモD]] と [[*   メモD  ]]");
  assert.equal(stored.get("C").body, "通常のメモB [[メモB]] [[* メモD]]");
  assert.equal(writes.length, 3);
  targetState = harness.foundation.getState("A");
  assert.equal(targetState.currentRevision, targetState.lastSavedRevision);
  assert.equal(harness.liveNote("A").revision, stored.get("A").revision);
});

test("外部保存が先行した参照元を基準snapshotとして改名し通常文章と対象外フィールドを維持する", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "", revision: 0, updatedAt: 1, tags: [], collectionId: "old" },
      { id: "B", title: "参照元", body: "古い本文 [[* メモB]]", revision: 0, updatedAt: 1, tags: ["tag-a"], collectionId: "old" }
    ]
  });
  harness.replaceStoredNote({
    id: "A", title: "メモB", body: "", revision: 4, updatedAt: 1,
    tags: ["tag-b"], collectionId: "external-target", isFlagged: true,
    attachments: [{ id: "attachment-a" }], localCreatedAt: "2026-08-26T00:00:00.000Z"
  });
  harness.replaceStoredNote({
    id: "B", title: "参照元", body: "別ウィンドウ保存本文 [[* メモB]]", revision: 1, updatedAt: 2,
    bodyUpdatedAt: 2, tags: ["tag-b"], collectionId: "external", isFlagged: true,
    source: { url: "https://example.com" }, localSavedAt: "2026-08-27T00:00:00.000Z"
  });

  harness.edit("メモC", "");
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");

  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.deepEqual(stored.get("A").tags, ["tag-b"]);
  assert.equal(stored.get("A").collectionId, "external-target");
  assert.equal(stored.get("A").isFlagged, true);
  assert.deepEqual(stored.get("A").attachments, [{ id: "attachment-a" }]);
  assert.equal(stored.get("A").localCreatedAt, "2026-08-26T00:00:00.000Z");
  assert.equal(stored.get("A").revision, 5);
  assert.equal(harness.foundation.getState("A").currentRevision, 5);
  assert.equal(stored.get("B").body, "別ウィンドウ保存本文 [[* メモC]]");
  assert.deepEqual(stored.get("B").tags, ["tag-b"]);
  assert.equal(stored.get("B").collectionId, "external");
  assert.equal(stored.get("B").isFlagged, true);
  assert.deepEqual(stored.get("B").source, { url: "https://example.com" });
  assert.equal(stored.get("B").localSavedAt, "2026-08-27T00:00:00.000Z");
});

test("基準snapshot取得後の同revision外部更新はtransaction内で全件中止し部分保存しない", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "", revision: 0, updatedAt: 1 },
      { id: "B", title: "参照元", body: "旧本文 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "C", title: "参照元2", body: "別参照 [[* メモB]]", revision: 0, updatedAt: 1 }
    ]
  });
  harness.edit("メモC", "");
  harness.scheduleSave();
  const rename = harness.enqueueNoteSave("A");
  harness.replaceStoredNote({ id: "B", title: "参照元", body: "外部の最新本文 [[* メモB]]", revision: 0, updatedAt: 99 });

  await assert.rejects(rename, (error) => error.code === "MEMO_LINK_RENAME_STORED_CONFLICT" && error.noteId === "B");
  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(stored.get("A").title, "メモB");
  assert.equal(stored.get("B").body, "外部の最新本文 [[* メモB]]");
  assert.equal(stored.get("C").body, "別参照 [[* メモB]]");
  assert.match(harness.state().saveStatusNotices.at(-1), /編集内容は失われていません/);
});

test("基準snapshot後のCodex threadだけの更新は競合にせず最新threadを維持する", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "", revision: 0, updatedAt: 1 },
      { id: "B", title: "参照元", body: "本文 [[* メモB]]", revision: 0, updatedAt: 1, codexChat: { threadId: "thread-a" } }
    ]
  });
  harness.edit("メモC", "");
  harness.scheduleSave();
  const rename = harness.enqueueNoteSave("A");
  harness.replaceStoredNote({
    id: "B", title: "参照元", body: "本文 [[* メモB]]", revision: 0, updatedAt: 1,
    codexChat: { threadId: "thread-b" }
  });
  await rename;

  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(stored.get("B").body, "本文 [[* メモC]]");
  assert.equal(stored.get("B").codexChat.threadId, "thread-b");
});

test("dirty受信側は通常文章を維持して正式リンクだけを冪等に合流し後続保存する", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "初期 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモB", body: "", revision: 0, updatedAt: 1 }
    ]
  });
  const dirtyBody = [
    "利用者の編集中文章 [[* メモB]] [[メモB]] [[*メモB]]",
    "`[[* メモB]]`",
    "```mermaid",
    "A[地域 [[* メモB]]]",
    "```"
  ].join("\n");
  harness.edit("参照元", dirtyBody);
  harness.scheduleSave();
  const beforeRevision = harness.liveNote("A").revision;
  harness.replaceStoredNote({ id: "A", title: "参照元", body: "初期 [[* メモC]]", revision: 5, updatedAt: 20 });
  const message = {
    type: "memo-link-renamed", renameId: "rename-1", targetNoteId: "B", oldTitle: "メモB", newTitle: "メモC",
    resolvedSourceNoteIds: ["A"], revisions: { A: 5 }, updatedAt: 20
  };

  await harness.applyMemoLinkRenameSync(message);
  const mergedRevision = harness.liveNote("A").revision;
  assert.equal(mergedRevision, 6);
  assert.equal(mergedRevision > beforeRevision, true);
  assert.equal(harness.liveNote("A").body, dirtyBody.replace("文章 [[* メモB]]", "文章 [[* メモC]]"));
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.state().pendingMemoSync, null);
  await harness.applyMemoLinkRenameSync(message);
  assert.equal(harness.liveNote("A").revision, mergedRevision);

  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.body, dirtyBody.replace("文章 [[* メモB]]", "文章 [[* メモC]]"));
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.state().pendingMemoSync, null);
});

test("IME変換中のdirty受信側は改名通知を保留しcomposition終了後の最新本文へ合流する", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "初期 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモB", body: "", revision: 0, updatedAt: 1 }
    ]
  });
  harness.edit("参照元", "変換中文字 [[* メモB]]");
  harness.scheduleSave();
  const revisionBeforeNotice = harness.liveNote("A").revision;
  harness.setEditorComposition("A");
  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-ime", targetNoteId: "B", oldTitle: "メモB", newTitle: "メモC",
    resolvedSourceNoteIds: ["A"], updatedAt: 20
  });
  assert.equal(harness.liveNote("A").body, "変換中文字 [[* メモB]]");
  assert.equal(harness.liveNote("A").revision, revisionBeforeNotice);

  harness.setEditorComposition(null);
  await harness.flushPendingMemoLinkRenameSyncs("A");
  assert.equal(harness.liveNote("A").body, "変換中文字 [[* メモC]]");
  assert.equal(harness.liveNote("A").revision, revisionBeforeNotice + 1);
});

test("対象タイトルのIME変換中は改名intentを確定後まで保留する", async () => {
  const harness = createHarness({
    initialNotes: [{ id: "A", title: "メモB", body: "本文", revision: 0, updatedAt: 1 }]
  });
  harness.setTitleComposition("A");
  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-title-ime", targetNoteId: "A",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: [], revisions: { A: 1 }, updatedAt: 20
  });
  assert.equal(harness.liveNote("A").title, "メモB");
  assert.equal((await harness.storedNotes()).find((note) => note.id === "A").title, "メモB");

  harness.setTitleComposition(null);
  await harness.flushPendingMemoLinkRenameSyncs("A");
  assert.equal(harness.liveNote("A").title, "メモC");
  assert.equal((await harness.storedNotes()).find((note) => note.id === "A").title, "メモC");
});

test("P2: 別メモの改名通知は参照元のタイトルIME中に両DOMを置き換えない", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "初期 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモB", body: "", revision: 0, updatedAt: 1 }
    ]
  });
  harness.setTitleComposition("A");
  harness.edit("へんかんちゅう", "初期 [[* メモB]]");
  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-source-title-ime", targetNoteId: "B",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: ["A"], updatedAt: 20
  });
  assert.equal(harness.state().title, "へんかんちゅう");
  assert.equal(harness.liveNote("A").title, "参照元");
  assert.equal(harness.liveNote("A").body, "初期 [[* メモB]]");
  assert.equal((await harness.storedNotes()).find(note => note.id === "A").body, "初期 [[* メモB]]");
  harness.edit("参照元", "初期 [[* メモB]]");
  harness.setTitleComposition(null);
  await harness.flushPendingMemoLinkRenameSyncs("A");
  assert.equal(harness.state().title, "参照元");
  assert.equal(harness.state().body, "初期 [[* メモC]]");
  assert.equal((await harness.storedNotes()).find(note => note.id === "A").body, "初期 [[* メモC]]");
});

test("P2: 改名対象の本文IME中にも対象タイトルの更新通知を保留する", async () => {
  const harness = createHarness({
    initialNotes: [{ id: "A", title: "メモB", body: "確定本文", revision: 0, updatedAt: 1 }]
  });
  harness.setEditorComposition("A");
  harness.edit("メモB", "未確定本文");
  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-target-body-ime", targetNoteId: "A",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: [], updatedAt: 20
  });
  assert.equal(harness.state().body, "未確定本文");
  assert.equal(harness.liveNote("A").body, "確定本文");
  assert.equal(harness.liveNote("A").title, "メモB");
  harness.edit("メモB", "確定本文");
  harness.setEditorComposition(null);
  await harness.flushPendingMemoLinkRenameSyncs("A");
  assert.equal(harness.state().title, "メモC");
  assert.equal(harness.state().body, "確定本文");
});

test("IME中の明示保存・予約ミラーは従前の確定値だけを保存する", async () => {
  const harness = createHarness();
  harness.edit("A", "先行確定編集");
  harness.scheduleSave();
  const revision = harness.liveNote("A").revision;
  harness.setEditorComposition("A");
  harness.edit("A", "未確定文字");
  harness.bodyInput("insertCompositionText");
  harness.runAllDraftTimersIncludingCleared();
  await harness.enqueueNoteSave("A");
  assert.equal(harness.liveNote("A").revision, revision);
  assert.equal(harness.liveNote("A").body, "先行確定編集");
  assert.equal((await harness.storedNotes()).find(note => note.id === "A").body, "先行確定編集");
  assert.equal(harness.state().draftMirrorWrites.at(-1).body, "先行確定編集");
  assert.equal(harness.state().body, "未確定文字");
});

test("遅延通常保存が改名batch後に旧リンクをcommitしてもclean通知の再検証で最新本文を修復する", async () => {
  const saveStarted = deferred();
  const releaseSave = deferred();
  let delayed = false;
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "初期 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモB", body: "対象", revision: 0, updatedAt: 1 }
    ],
    writer: async (value) => {
      if (Array.isArray(value) || value.id !== "A" || delayed) return;
      delayed = true;
      saveStarted.resolve();
      await releaseSave.promise;
    }
  });
  harness.edit("参照元", "タブAの編集 [[* メモB]]");
  harness.scheduleSave();
  harness.runNextTimer();
  await saveStarted.promise;

  harness.replaceStoredNote({ id: "A", title: "参照元", body: "初期 [[* メモC]]", revision: 2, updatedAt: 20 });
  harness.replaceStoredNote({ id: "B", title: "メモC", body: "対象", revision: 1, updatedAt: 20 });
  assert.equal((await harness.storedNotes()).find((note) => note.id === "A").body, "初期 [[* メモC]]");
  releaseSave.resolve();
  await harness.foundation.whenIdle("A");
  assert.equal((await harness.storedNotes()).find((note) => note.id === "A").body, "タブAの編集 [[* メモB]]");

  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-clean-late", targetNoteId: "B",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: ["A"], revisions: { A: 2, B: 1 }, updatedAt: 20
  });
  const storedA = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(storedA.body, "タブAの編集 [[* メモC]]");
  assert.equal(harness.liveNote("A").body, storedA.body);
  assert.equal(harness.foundation.getState("A").currentRevision, storedA.revision);
  assert.equal(harness.foundation.getState("A").lastSavedRevision, storedA.revision);
  assert.equal(harness.foundation.getState("A").status, "saved");
});

test("saving中に届いた改名intentは古い通常保存完了後まで保持して旧リンクを再検証する", async () => {
  const saveStarted = deferred();
  const releaseSave = deferred();
  let delayed = false;
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "初期 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモB", body: "対象", revision: 0, updatedAt: 1 }
    ],
    writer: async (value) => {
      if (Array.isArray(value) || value.id !== "A" || delayed) return;
      delayed = true;
      saveStarted.resolve();
      await releaseSave.promise;
    }
  });
  harness.edit("参照元", "保存中の編集 [[* メモB]]");
  harness.scheduleSave();
  harness.runNextTimer();
  await saveStarted.promise;
  harness.replaceStoredNote({ id: "A", title: "参照元", body: "初期 [[* メモC]]", revision: 2, updatedAt: 20 });
  harness.replaceStoredNote({ id: "B", title: "メモC", body: "対象", revision: 1, updatedAt: 20 });

  const intent = harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-during-save", targetNoteId: "B",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: ["A"], revisions: { A: 2, B: 1 }, updatedAt: 20
  });
  await Promise.resolve();
  assert.equal(harness.foundation.getState("A").status, "saving");
  releaseSave.resolve();
  await intent;

  const storedA = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(storedA.body, "保存中の編集 [[* メモC]]");
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.state().pendingMemoSync, null);
});

test("改名対象自身の遅延通常保存は本文を保持し旧タイトルだけを通知後に修復する", async () => {
  const saveStarted = deferred();
  const releaseSave = deferred();
  let delayed = false;
  const harness = createHarness({
    initialNotes: [{ id: "A", title: "メモB", body: "旧本文", revision: 0, updatedAt: 1 }],
    writer: async (value) => {
      if (Array.isArray(value) || value.id !== "A" || delayed) return;
      delayed = true;
      saveStarted.resolve();
      await releaseSave.promise;
    }
  });
  harness.edit("メモB", "タブAの本文編集");
  harness.scheduleSave();
  harness.runNextTimer();
  await saveStarted.promise;
  harness.replaceStoredNote({ id: "A", title: "メモC", body: "旧本文", revision: 2, updatedAt: 20 });
  releaseSave.resolve();
  await harness.foundation.whenIdle("A");

  await harness.applyMemoLinkRenameSync({
    type: "memo-link-renamed", renameId: "rename-target-late", targetNoteId: "A",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: [], revisions: { A: 2 }, updatedAt: 20
  });
  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.title, "メモC");
  assert.equal(stored.body, "タブAの本文編集");
  assert.equal(harness.liveNote("A").title, "メモC");
  assert.equal(harness.liveNote("A").body, "タブAの本文編集");
});

test("本番改名修復transactionは最新レコードの対象外フィールドを保持し重複適用を書き込まない", async () => {
  const initial = {
    id: "A", title: "参照元", body: "最新文章 [[* メモB]]", revision: 4, updatedAt: 10,
    tags: ["tag-new"], collectionId: "collection-new", isFlagged: true,
    attachments: [{ id: "attachment-new" }], source: { url: "https://example.com/new" },
    codexChat: { threadId: "thread-new", messages: [{ role: "user", content: "new" }] },
    localCreatedAt: 11, localSavedAt: 12, customMetadata: { keep: true }
  };
  const harness = createProductionMemoLinkRenameRepairHarness([initial]);
  const message = {
    type: "memo-link-renamed", renameId: "rename-fields", targetNoteId: "B",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: ["A"], revisions: { A: 5 }, updatedAt: 20
  };
  const first = await harness.reconcile("A", message);
  const second = await harness.reconcile("A", message);
  const saved = harness.stored.get("A");
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(harness.writeCount(), 1);
  assert.equal(harness.notifications.length, 1);
  assert.equal(saved.body, "最新文章 [[* メモC]]");
  assert.equal(saved.revision, 6);
  for (const field of ["tags", "collectionId", "isFlagged", "attachments", "source", "codexChat", "localCreatedAt", "localSavedAt", "customMetadata"]) {
    assert.deepEqual(saved[field], initial[field]);
  }
});

test("改名通知後に利用者が付けた別タイトルは旧タイトル一致でないため上書きしない", async () => {
  const harness = createProductionMemoLinkRenameRepairHarness([
    { id: "A", title: "利用者の新タイトル", body: "本文", revision: 7, updatedAt: 30 }
  ]);
  const result = await harness.reconcile("A", {
    type: "memo-link-renamed", renameId: "rename-user-title", targetNoteId: "A",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: [], revisions: { A: 6 }, updatedAt: 20
  });
  assert.equal(result.changed, false);
  assert.equal(harness.writeCount(), 0);
  assert.equal(harness.stored.get("A").title, "利用者の新タイトル");
});

test("同じrename IDの重複通知はメモ別完了後に冪等で連続改名は順番どおり確定する", async () => {
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "参照元", body: "利用者文章 [[* メモB]]", revision: 0, updatedAt: 1 },
      { id: "B", title: "メモD", body: "対象", revision: 2, updatedAt: 30 }
    ]
  });
  const toC = {
    type: "memo-link-renamed", renameId: "rename-to-c", targetNoteId: "B",
    oldTitle: "メモB", newTitle: "メモC", resolvedSourceNoteIds: ["A"], revisions: { A: 1, B: 1 }, updatedAt: 20
  };
  const toD = {
    type: "memo-link-renamed", renameId: "rename-to-d", targetNoteId: "B",
    oldTitle: "メモC", newTitle: "メモD", resolvedSourceNoteIds: ["A"], revisions: { A: 2, B: 2 }, updatedAt: 30
  };
  await harness.applyMemoLinkRenameSync(toC);
  const revisionAfterC = (await harness.storedNotes()).find((note) => note.id === "A").revision;
  const writesAfterC = harness.state().memoLinkRenameRepairWrites.length;
  await harness.applyMemoLinkRenameSync(toC);
  assert.equal((await harness.storedNotes()).find((note) => note.id === "A").revision, revisionAfterC);
  assert.equal(harness.state().memoLinkRenameRepairWrites.length, writesAfterC);

  await harness.applyMemoLinkRenameSync(toD);
  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(stored.get("A").body, "利用者文章 [[* メモD]]");
  assert.equal(stored.get("B").title, "メモD");
  assert.equal(harness.foundation.getState("A").status, "saved");
});

test("改名batch保存中の追加入力はlive draftへ残し安全なリンク合流後に保存する", async () => {
  const batchStarted = deferred();
  const releaseBatch = deferred();
  const harness = createHarness({
    initialNotes: [{ id: "A", title: "メモB", body: "自己 [[* メモB]]", revision: 0, updatedAt: 1 }],
    writer: async (value) => {
      if (!Array.isArray(value)) return;
      batchStarted.resolve();
      await releaseBatch.promise;
    }
  });
  harness.edit("メモC", "自己 [[* メモB]]");
  harness.scheduleSave();
  const rename = harness.enqueueNoteSave("A");
  await batchStarted.promise;
  harness.edit("メモC", "保存中の追加入力 [[* メモB]]");
  harness.scheduleSave();
  releaseBatch.resolve();
  const results = await rename;

  const committedRevision = results[0].request.revision;
  assert.equal(harness.liveNote("A").body, "保存中の追加入力 [[* メモC]]");
  assert.equal(harness.state().drafts.some((note) => note.id === "A"), true);
  assert.equal(harness.liveNote("A").revision > committedRevision, true);
  assert.equal(harness.foundation.getState("A").dirty, true);
  harness.runNextTimer();
  await harness.foundation.whenIdle("A");
  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.body, "保存中の追加入力 [[* メモC]]");
  assert.equal(stored.revision, harness.liveNote("A").revision);
});

test("メモリンク改名batch失敗時は部分保存せず新題名をdirty・errorのlive draftとして維持する", async () => {
  const transactionError = new Error("rename transaction aborted");
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "", revision: 0, updatedAt: 1 },
      { id: "B", title: "参照元", body: "[[* メモB]]", revision: 0, updatedAt: 1, bodyUpdatedAt: 1 }
    ],
    writer: async (value) => { if (Array.isArray(value)) throw transactionError; }
  });
  harness.edit("メモC", "");
  harness.scheduleSave();
  await assert.rejects(harness.enqueueNoteSave("A"), (error) => error === transactionError);

  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  assert.equal(stored.get("A").title, "メモB");
  assert.equal(stored.get("B").body, "[[* メモB]]");
  assert.equal(harness.liveNote("A").title, "メモC");
  assert.equal(harness.liveNote("B").body, "[[* メモB]]");
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.foundation.getState("A").status, "error");
  assert.equal(harness.foundation.getState("B").status, "error");
});

test("参照元revisionが保存キュー待機中に変わった場合は改名batchをwriter前に中止して最新本文を上書きしない", async () => {
  const sourceWriteStarted = deferred();
  const releaseSourceWrite = deferred();
  const batchWrites = [];
  const harness = createHarness({
    initialNotes: [
      { id: "A", title: "メモB", body: "", revision: 0, updatedAt: 1 },
      { id: "B", title: "参照元", body: "[[* メモB]]", revision: 0, updatedAt: 1, bodyUpdatedAt: 1 }
    ],
    writer: async (value) => {
      if (Array.isArray(value)) batchWrites.push(structuredClone(value));
      else if (value.id === "B") {
        sourceWriteStarted.resolve();
        await releaseSourceWrite.promise;
      }
    }
  });

  const sourceDraft = harness.markDraftDirty("B");
  const sourceSave = harness.enqueueNoteSave("B");
  await sourceWriteStarted.promise;
  harness.edit("メモC", "");
  harness.scheduleSave();
  const renameSave = harness.enqueueNoteSave("A");
  await Promise.resolve();
  sourceDraft.body = "保存待機中の最新本文 [[* メモB]]";
  sourceDraft.revision = harness.foundation.markChanged("B", sourceDraft.revision);
  releaseSourceWrite.resolve();
  await sourceSave;
  await assert.rejects(renameSave, (error) => error.code === "MEMO_LINK_RENAME_STALE");

  assert.equal(batchWrites.length, 0);
  assert.equal(harness.liveNote("B").body, "保存待機中の最新本文 [[* メモB]]");
  assert.equal(harness.foundation.getState("B").dirty, true);
  assert.match(harness.state().saveStatusNotices.at(-1), /古い本文の保存を中止/);
});

test("タグ変更はタグ件数を更新し通常保存成功では重複描画しない", async () => {
  const harness = createHarness();
  await harness.updateCurrentNoteTags(["tag-a"]);

  const state = harness.state();
  assert.deepEqual(Array.from(harness.liveNote("A").tags), ["tag-a"]);
  assert.equal(state.tagPanelRenderCount, 1);
  assert.equal(state.collectionExplorerRenderCount, 0);
});

test("コレクション変更のatomic batchはコレクション件数を更新する", async () => {
  const harness = createHarness();
  await harness.mutateNotesAtomically(["A"], (note) => { note.collectionId = "moved"; });

  const state = harness.state();
  assert.equal(harness.liveNote("A").collectionId, "moved");
  assert.equal(state.collectionExplorerRenderCount, 1);
});

test("実アプリ経路G: 本文保存とフォント・全初期化・複数コレクション移動を直列かつ原子的に保存する", async () => {
  const firstWrite = deferred();
  const writes = [];
  let singleWrites = 0;
  const harness = createHarness({
    writer: async (value, options) => {
      writes.push(structuredClone(value));
      if (!options?.batch && singleWrites++ === 0) await firstWrite.promise;
    }
  });
  harness.edit("A body", "本文保存中");
  harness.scheduleSave();
  harness.runNextTimer();
  await Promise.resolve();

  const fontSave = harness.mutateNotesAtomically(["A"], (note) => {
    note.fontSettings = { enabled: true, bodyFontId: "serif" };
  });
  firstWrite.resolve();
  await fontSave;
  assert.equal(harness.liveNote("A").body, "本文保存中");
  assert.equal(harness.liveNote("A").fontSettings.bodyFontId, "serif");

  harness.liveNote("B").fontSettings = { enabled: true, bodyFontId: "sans" };
  await harness.mutateNotesAtomically(["A", "B"], (note) => { delete note.fontSettings; });
  await harness.mutateNotesAtomically(["B", "A"], (note) => { note.collectionId = "moved"; });
  const batchWrites = writes.filter(Array.isArray);
  assert.equal(batchWrites.length, 3);
  assert.equal(batchWrites.every((batch) => batch.every((note) => note.body === (note.id === "A" ? "本文保存中" : "B0"))), true);
  assert.equal(batchWrites.at(-1).every((note) => note.collectionId === "moved"), true);
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.foundation.getState("B").dirty, false);
});

test("実アプリ経路G: ゴミ箱batch失敗後はbatch変更を破棄し通常編集だけを後続保存する", async () => {
  const transactionError = new Error("trash transaction aborted");
  const singleWrites = [];
  const harness = createHarness({
    writer: async (value, options) => {
      if (options?.batch) throw transactionError;
      singleWrites.push(structuredClone(value));
    }
  });
  harness.edit("A edited", "失われない本文");
  const beforeRevision = harness.liveNote("A").revision;
  await assert.rejects(harness.mutateNotesAtomically(["A", "B"], (note) => {
    note.deletedAt = "2026-08-23T00:00:00.000Z";
  }), (error) => error === transactionError);

  assert.equal(harness.liveNote("A").body, "失われない本文");
  assert.equal(harness.liveNote("A").deletedAt, undefined);
  assert.equal(harness.liveNote("B").deletedAt, undefined);
  assert.equal(harness.liveNote("A").revision > beforeRevision, true);
  assert.equal(harness.foundation.getState("A").dirty, true);
  assert.equal(harness.foundation.getState("B").dirty, false);
  assert.equal(harness.state().saveStatuses.at(-1), "error");
  assert.equal(harness.state().renderAllCount, 0);
  assert.equal(harness.state().renderListCount, 0);
  assert.equal(harness.state().invalidateTermRelationIndexCount, 0);

  await harness.enqueueNoteSave("A");
  harness.openNote("B");
  harness.edit("B edited", "Bの通常編集");
  harness.scheduleSave();
  harness.runNextTimer();
  await harness.foundation.whenIdle("B");
  assert.equal(singleWrites.find((note) => note.id === "A").body, "失われない本文");
  assert.equal(singleWrites.find((note) => note.id === "A").deletedAt, undefined);
  assert.equal(singleWrites.find((note) => note.id === "B").deletedAt, undefined);
});

test("実アプリ経路G: batch待機中の本文編集は失敗後もdirtyで残り通常保存できる", async () => {
  const gate = deferred();
  const transactionError = new Error("custom writer aborted");
  const singleWrites = [];
  const harness = createHarness({
    writer: async (value, options) => {
      if (options?.batch) {
        await gate.promise;
        throw transactionError;
      }
      singleWrites.push(structuredClone(value));
    }
  });

  const batchSave = harness.mutateNotesAtomically(["A", "B"], (note) => {
    note.collectionId = "batch-only";
  });
  await Promise.resolve();
  harness.edit("A concurrent", "batch中の追加入力");
  harness.scheduleSave();
  harness.runNextTimer();
  gate.resolve();
  await assert.rejects(batchSave, (error) => error === transactionError);

  assert.equal(harness.liveNote("A").body, "batch中の追加入力");
  assert.equal(harness.liveNote("A").collectionId, "old");
  assert.equal(harness.foundation.getState("A").dirty, true);
  await Promise.resolve();
  await harness.foundation.whenIdle("A");
  assert.equal(singleWrites.at(-1).body, "batch中の追加入力");
  assert.equal(singleWrites.at(-1).collectionId, "old");
});

test("実アプリ経路G: batch成功待機中の本文編集を消さず、batch変更とともに後続保存する", async () => {
  const gate = deferred();
  const writes = [];
  const harness = createHarness({
    writer: async (value, options) => {
      writes.push(structuredClone(value));
      if (options?.batch) await gate.promise;
    }
  });

  const batchSave = harness.mutateNotesAtomically(["A", "B"], (note) => {
    note.collectionId = "committed-batch";
  });
  await Promise.resolve();
  harness.edit("A concurrent", "成功待機中の追加入力");
  harness.scheduleSave();
  harness.runNextTimer();
  gate.resolve();
  await batchSave;

  assert.equal(harness.liveNote("A").body, "成功待機中の追加入力");
  assert.equal(harness.liveNote("A").collectionId, "committed-batch");
  assert.equal(harness.foundation.getState("A").dirty, true);
  await Promise.resolve();
  await harness.foundation.whenIdle("A");
  const lastSingleA = writes.filter((value) => !Array.isArray(value) && value.id === "A").at(-1);
  assert.equal(lastSingleA.body, "成功待機中の追加入力");
  assert.equal(lastSingleA.collectionId, "committed-batch");
});

test("本番handleNoteSaveSuccessは背景Aのstale完了で表示中BとAのlive draftを変更しない", async () => {
  const gate = deferred();
  const harness = createHarness({ writer: async () => gate.promise });
  harness.edit("A first", "A stale");
  harness.scheduleSave();
  harness.runNextTimer();
  await Promise.resolve();
  harness.edit("A latest", "A live draft");
  harness.scheduleSave();
  harness.openNote("B");
  harness.edit("B live", "Bの表示中draft");
  harness.scheduleSave();
  gate.resolve();
  await harness.foundation.whenIdle("A");

  assert.equal(harness.state().currentId, "B");
  assert.equal(harness.state().title, "B live");
  assert.equal(harness.state().body, "Bの表示中draft");
  assert.equal(harness.liveNote("A").body, "A live draft");
  assert.equal(harness.foundation.getState("A").dirty, false);
  assert.equal(harness.foundation.getState("B").dirty, true);
  assert.deepEqual(Array.from(harness.liveNote("B").tags), []);
  assert.equal(harness.state().renderAllCount, 0);
  assert.equal(harness.state().renderListCount > 0, true);
});

function codexAtomicInitialNotes(count = 2) {
  return Array.from({ length: count }, (_, index) => {
    const id = index === 0 ? "A" : index === 1 ? "B" : "C";
    return {
      id,
      title: id,
      body: index === 0 ? "本文0" : `${id}0`,
      revision: 0,
      tags: [],
      collectionId: "old",
      isFlagged: false,
      updatedAt: 1,
      ...(index === 0 ? { codexChat: { threadId: "thread-a", lastUsedAt: "2026-08-25T00:00:00.000Z", title: "A" } } : {})
    };
  });
}

const threadB = Object.freeze({ threadId: "thread-b", lastUsedAt: "2026-08-25T00:01:00.000Z", title: "B" });

test("本番updateNotesTransactionは同一transaction内で全件の確定Codex値だけをmergeして実保存snapshotを返す", async () => {
  const production = createProductionBatchWriterHarness([
    { id: "A", body: "DB本文A", revision: 0, codexChat: threadB },
    { id: "B", body: "DB本文B", revision: 0 }
  ]);
  const snapshots = [
    { id: "A", body: "batch本文A", revision: 1, codexChat: { threadId: "thread-a" }, isFlagged: true },
    { id: "B", body: "batch本文B", revision: 1, codexChat: { threadId: "thread-old" }, isFlagged: true }
  ];
  const saved = await production.updateNotesTransaction(snapshots, { preserveStoredCodexThread: true });

  assert.equal(production.transactionCount(), 1);
  assert.equal(production.stored.get("A").body, "batch本文A");
  assert.equal(production.stored.get("A").isFlagged, true);
  assert.equal(production.stored.get("A").codexChat.threadId, "thread-b");
  assert.equal(production.stored.get("B").body, "batch本文B");
  assert.equal(Object.hasOwn(production.stored.get("B"), "codexChat"), false);
  assert.equal(saved[0].codexChat.threadId, "thread-b");
  assert.equal(Object.hasOwn(saved[1], "codexChat"), false);
  assert.equal(snapshots[0].codexChat.threadId, "thread-a");
  assert.equal(snapshots[1].codexChat.threadId, "thread-old");
  assert.equal(production.notifications[0].codexChat.threadId, "thread-b");
});

test("本番transactionは同revision外部更新で本文全件を停止し原稿を同一transactionで保全する", async () => {
  const initial = [
    { id: "A", title: "メモB", body: "対象", revision: 0, updatedAt: 1 },
    { id: "B", title: "参照元", body: "旧本文 [[* メモB]]", revision: 0, updatedAt: 1 },
    { id: "C", title: "参照元2", body: "旧本文2 [[* メモB]]", revision: 0, updatedAt: 1 }
  ];
  const production = createProductionBatchWriterHarness(initial);
  const baselines = new Map(initial.map((note) => [note.id, structuredClone(note)]));
  production.stored.set("B", { id: "B", title: "参照元", body: "外部保存本文 [[* メモB]]", revision: 0, updatedAt: 99 });
  const snapshots = [
    { ...initial[0], title: "メモC", revision: 1, updatedAt: 2 },
    { ...initial[1], body: "旧本文 [[* メモC]]", revision: 1, updatedAt: 2 },
    { ...initial[2], body: "旧本文2 [[* メモC]]", revision: 1, updatedAt: 2 }
  ];

  await assert.rejects(production.updateNotesTransaction(snapshots, {
    prepareStoredNote(proposed, stored) {
      const baseline = baselines.get(proposed.id);
      if (JSON.stringify(baseline) !== JSON.stringify(stored)) {
        throw Object.assign(new Error("stored conflict"), { code: "MEMO_LINK_RENAME_STORED_CONFLICT", noteId: proposed.id });
      }
      return { ...stored, title: proposed.title, body: proposed.body, revision: proposed.revision, updatedAt: proposed.updatedAt };
    }
  }), (error) => error.code === "NOTE_SAVE_CONFLICT" && error.noteId === "B" && error.preserved === true);

  assert.equal(production.stored.get("A").title, "メモB");
  assert.equal(production.stored.get("B").body, "外部保存本文 [[* メモB]]");
  assert.equal(production.stored.get("C").body, "旧本文2 [[* メモB]]");
  assert.deepEqual(production.notifications, []);
  assert.equal(production.recovery.size, 6);
  for (const note of snapshots) assert.equal(production.recovery.get(`draft:batch-${note.id}-${note.revision}`).body, note.body);
});

test("通常custom writerだけがCodex保護helperを明示し、バックアップ全体置換は従来writerを維持する", () => {
  const localMetadataWriter = sourceBetween("async function applyLocalSaveMetadata", "function localSaveBoundaryChanged");
  const webClipWriter = sourceBetween("const writeWebClipTransaction", "return noteForSave(memoId)");
  const collectionDeletionWriter = sourceBetween("const writeDeletionTransaction", "if (affected.length)");
  const backupWriter = sourceBetween("async function applyPortableBackupImport", "async function importPastedItNewsJson");

  assert.match(localMetadataWriter, /preserveStoredCodexThread: true/);
  assert.match(webClipWriter, /updateNotesTransaction[\s\S]*preserveStoredCodexThread: true[\s\S]*ATTACHMENT_STORE_NAME/);
  assert.match(collectionDeletionWriter, /updateNotesTransaction[\s\S]*preserveStoredCodexThread: true[\s\S]*COLLECTION_STORE_NAME/);
  assert.doesNotMatch(backupWriter, /preserveStoredCodexThread: true/);
});

test("Codex先行: ロック待ちatomic batchはtransaction内のthread-bを維持してDB・メモリ・結果へ反映する", async () => {
  const codexStarted = deferred();
  const releaseCodex = deferred();
  const harness = createHarness({ initialNotes: codexAtomicInitialNotes() });
  const codexSave = harness.saveCodexThread("A", threadB, async () => {
    codexStarted.resolve();
    await releaseCodex.promise;
  });
  await codexStarted.promise;

  const batchSave = harness.mutateNotesAtomically(["A"], (note) => { note.isFlagged = true; });
  releaseCodex.resolve();
  const [, results] = await Promise.all([codexSave, batchSave]);
  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  const memory = harness.liveNote("A");

  assert.equal(results[0].request.snapshot.codexChat.threadId, "thread-a");
  assert.equal(results[0].savedSnapshot.codexChat.threadId, "thread-b");
  assert.equal(stored.body, "本文0");
  assert.equal(stored.isFlagged, true);
  assert.equal(stored.codexChat.threadId, "thread-b");
  assert.equal(memory.body, "本文0");
  assert.equal(memory.isFlagged, true);
  assert.equal(memory.codexChat.threadId, "thread-b");
});

test("atomic batch先行: batch完了後のCodex保存でフラグとthread-bをともに維持する", async () => {
  const batchStarted = deferred();
  const releaseBatch = deferred();
  const harness = createHarness({
    initialNotes: codexAtomicInitialNotes(),
    writer: async (_value, options) => {
      if (!options?.batch) return;
      batchStarted.resolve();
      await releaseBatch.promise;
    }
  });
  const batchSave = harness.mutateNotesAtomically(["A"], (note) => { note.isFlagged = true; });
  await batchStarted.promise;
  const codexSave = harness.saveCodexThread("A", threadB);
  releaseBatch.resolve();
  await Promise.all([batchSave, codexSave]);

  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.isFlagged, true);
  assert.equal(stored.codexChat.threadId, "thread-b");
  assert.equal(harness.liveNote("A").isFlagged, true);
  assert.equal(harness.liveNote("A").codexChat.threadId, "thread-b");
});

test("Codex解除先行: 古いthread-a入りbatchから解除済みthreadを復活させない", async () => {
  const codexStarted = deferred();
  const releaseCodex = deferred();
  const harness = createHarness({ initialNotes: codexAtomicInitialNotes() });
  const codexSave = harness.saveCodexThread("A", null, async () => {
    codexStarted.resolve();
    await releaseCodex.promise;
  });
  await codexStarted.promise;
  const batchSave = harness.mutateNotesAtomically(["A"], (note) => { note.isFlagged = true; });
  releaseCodex.resolve();
  const [, results] = await Promise.all([codexSave, batchSave]);

  const stored = (await harness.storedNotes()).find((note) => note.id === "A");
  assert.equal(stored.isFlagged, true);
  assert.equal(Object.hasOwn(stored, "codexChat"), false);
  assert.equal(Object.hasOwn(harness.liveNote("A"), "codexChat"), false);
  assert.equal(Object.hasOwn(results[0].savedSnapshot, "codexChat"), false);
});

test("batch失敗: merge後のtransaction abortは部分更新せずdraft・revision・idle・Codex状態を維持する", async () => {
  const codexStarted = deferred();
  const releaseCodex = deferred();
  const batchError = new Error("atomic transaction aborted after Codex merge");
  const harness = createHarness({
    initialNotes: codexAtomicInitialNotes(),
    writer: async (_value, options) => { if (options?.batch) throw batchError; }
  });
  const codexSave = harness.saveCodexThread("A", threadB, async () => {
    codexStarted.resolve();
    await releaseCodex.promise;
  });
  await codexStarted.promise;
  const batchSave = harness.mutateNotesAtomically(["A"], (note) => { note.isFlagged = true; });
  harness.edit("A edited", "失われない本文");
  harness.scheduleSave();
  releaseCodex.resolve();
  await codexSave;
  const coordinatorBeforeFailure = structuredClone(harness.codexState("thread-b"));
  await assert.rejects(batchSave, (error) => error === batchError);
  const idleState = await harness.foundation.whenIdle("A");
  const stored = (await harness.storedNotes()).find((note) => note.id === "A");

  assert.equal(stored.body, "本文0");
  assert.equal(stored.isFlagged, false);
  assert.equal(stored.codexChat.threadId, "thread-b");
  assert.equal(harness.liveNote("A").body, "失われない本文");
  assert.equal(harness.liveNote("A").isFlagged, false);
  assert.equal(harness.liveNote("A").codexChat.threadId, "thread-b");
  assert.equal(idleState.currentRevision, harness.liveNote("A").revision);
  assert.equal(idleState.lastSavedRevision, 0);
  assert.equal(idleState.dirty, true);
  assert.deepEqual(harness.codexState("thread-b"), coordinatorBeforeFailure);
});

test("複数メモbatch: 競合メモだけ最新Codex値をmergeし、全件原子保存中も対象外メモを待たせない", async () => {
  const codexStarted = deferred();
  const releaseCodex = deferred();
  const unrelatedCompleted = deferred();
  const harness = createHarness({ initialNotes: codexAtomicInitialNotes(3) });
  const codexSave = harness.saveCodexThread("A", threadB, async () => {
    codexStarted.resolve();
    await releaseCodex.promise;
  });
  await codexStarted.promise;
  const batchSave = harness.mutateNotesAtomically(["B", "A"], (note) => { note.collectionId = "moved"; });
  const unrelated = harness.foundation.runExclusive(["C"], async () => { unrelatedCompleted.resolve(); });
  await unrelatedCompleted.promise;
  harness.markDraftDirty("A");
  releaseCodex.resolve();
  const [, results] = await Promise.all([codexSave, batchSave, unrelated]);
  const stored = new Map((await harness.storedNotes()).map((note) => [note.id, note]));
  const draftA = harness.state().drafts.find((note) => note.id === "A");

  assert.equal(stored.get("A").collectionId, "moved");
  assert.equal(stored.get("A").codexChat.threadId, "thread-b");
  assert.equal(stored.get("B").collectionId, "moved");
  assert.equal(stored.get("B").codexChat, undefined);
  assert.equal(stored.get("C").collectionId, "old");
  assert.equal(harness.liveNote("A").collectionId, "moved");
  assert.equal(draftA.codexChat.threadId, "thread-b");
  assert.equal(results.find(({ request }) => request.noteId === "A").savedSnapshot.codexChat.threadId, "thread-b");
});

test("意図的な全体置換writerはCodex保護を適用せず従来どおり入力snapshotで置換する", async () => {
  const harness = createHarness({ initialNotes: codexAtomicInitialNotes() });
  const results = await harness.mutateNotesAtomically(["A"], (note) => {
    note.body = "バックアップ本文";
    delete note.codexChat;
  }, (snapshots) => harness.writeFullReplacement(snapshots));
  const stored = (await harness.storedNotes()).find((note) => note.id === "A");

  assert.equal(stored.body, "バックアップ本文");
  assert.equal(Object.hasOwn(stored, "codexChat"), false);
  assert.equal(Object.hasOwn(harness.liveNote("A"), "codexChat"), false);
  assert.equal(Object.hasOwn(results[0].savedSnapshot, "codexChat"), false);
});

test("実アプリ保存経路: Figure複製は全競合IDだけを除去して選択位置・参照を維持する", async () => {
  const figure = serializeImageBlock([{ id: "asset", alt: "資料", figureMetadata: { caption: "caption" } }], "説明", "left", "normal", "figure-original");
  const timeline = serializeTimelineBlock({ id: "timeline", items: [{ id: "item", figureId: "figure-original" }] });
  const original = figure + "\n" + timeline;
  const duplicate = original + "\n" + figure;
  const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: original, revision: 0 }] });
  harness.edit("A", duplicate);
  const start = duplicate.lastIndexOf("![資料]");
  harness.select(start, start + 5, "backward");
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");
  const state = harness.state();
  const normalized = removeDuplicateFigureIds(duplicate).body;
  assert.equal(state.body, normalized);
  assert.equal(state.selectionStart, normalized.lastIndexOf("![資料]"));
  assert.equal(state.selectionEnd, state.selectionStart + 5);
  assert.equal(state.selectionDirection, "backward");
  assert.equal((await harness.storedNotes())[0].body, normalized);
  assert.ok(splitImageBlocks(normalized).filter((block) => block.type === "image").every((block) => !block.figureId));
  const removed = replaceImageBlock(normalized, splitImageBlocks(normalized).find((block) => block.type === "image"), [], "");
  harness.edit("A", removed);
  harness.scheduleSave();
  await harness.enqueueNoteSave("A");
  const stored = await harness.storedNotes();
  const reloaded = createHarness({ initialNotes: stored });
  reloaded.openNote("A");
  assert.equal(reloaded.state().body, removed);
  assert.equal(splitTimelineBlocks(removed).find((block) => block.type === "timeline").timeline.items[0].figureId, "figure-original");
  assert.equal(splitImageBlocks(removed).find((block) => block.type === "image").figureId, undefined);
});
test("実アプリopenNote: 未正規化の旧保存本文も削除前に競合Figure IDを退役させる", async () => {
  const figure = serializeImageBlock([{ id: "asset", alt: "資料" }], "", "center", "normal", "duplicate-id");
  const duplicate = figure + "\n" + figure;
  const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: duplicate, revision: 0 }] });
  harness.openNote("A");
  const normalized = removeDuplicateFigureIds(duplicate).body;
  assert.equal(harness.state().body, normalized);
  await harness.enqueueNoteSave("A");
  assert.equal((await harness.storedNotes())[0].body, normalized);
});

test("Figure付き長文の通常insertText・削除・タイトル入力は重複Figure解析を呼ばない", () => {
  const figures = Array.from({ length: 60 }, (_, index) => serializeImageBlock([{ id: "asset-" + index }], "", "center", "normal", "figure-" + index)).join("\n");
  const original = ("長文レポートの本文\n".repeat(6000)) + figures;
  const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: original, revision: 0 }] });
  assert.match(original, /memo-nexus:figure-id:/);
  for (let index = 0; index < 20; index += 1) {
    harness.edit("A", original + "入力" + index);
    harness.bodyInput("insertText");
    harness.edit("A", original);
    harness.bodyInput("deleteContentBackward");
    harness.edit("題名" + index, original);
    harness.titleInput("insertText");
  }
  assert.equal(harness.state().figureNormalizationCalls, 0);
  assert.equal(harness.state().body, original);
  assert.equal(harness.foundation.getState("A").dirty, true);
});
for (const inputType of ["insertFromPaste", "insertFromDrop"]) {
  test("実inputハンドラー: " + inputType + "反映後だけ安全化し通常入力は走査しない", () => {
    const figure = serializeImageBlock([{ id: "asset", alt: "資料" }], "", "center", "normal", "figure");
    const timeline = serializeTimelineBlock({ id: "timeline", items: [{ id: "item", figureId: "figure" }] });
    const original = figure + "\n" + timeline;
    const duplicated = figure + "\n" + original;
    const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: original, revision: 0 }] });
    harness.edit("A", duplicated);
    harness.select(figure.length + 1, figure.length + 1, "none");
    harness.bodyInput(inputType);
    assert.equal(harness.state().body, removeDuplicateFigureIds(duplicated).body);
    assert.equal(harness.state().figureNormalizationCalls, 1);
    assert.equal(harness.state().selectionStart, figure.length + 1 - "<!-- memo-nexus:figure-id:figure -->\n".length);
    assert.equal(splitTimelineBlocks(harness.state().body).find((entry) => entry.type === "timeline").timeline.items[0].figureId, "figure");
    assert.ok(splitImageBlocks(harness.state().body).filter((entry) => entry.type === "image").every((entry) => !entry.figureId));
    harness.bodyInput("insertText");
    harness.titleInput("insertText");
    assert.equal(harness.state().figureNormalizationCalls, 1);
  });
}
test("draft mirrorの実書込み境界で安全化し、dirtyと最新revisionを保持する", async () => {
  const figure = serializeImageBlock([{ id: "asset" }], "", "center", "normal", "figure");
  const duplicated = figure + "\n" + figure;
  const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: figure, revision: 0 }] });
  harness.edit("A", duplicated);
  harness.scheduleSave();
  assert.equal(harness.state().figureNormalizationCalls, 0);
  assert.equal(harness.state().body, duplicated);
  harness.runAllDraftTimersIncludingCleared();
  const normalized = removeDuplicateFigureIds(duplicated).body;
  assert.equal(harness.state().body, normalized);
  assert.equal(harness.state().draftMirrorWrites[0].body, normalized);
  assert.equal(harness.state().draftMirrorWrites[0].revision, harness.foundation.getState("A").currentRevision);
  assert.equal(harness.foundation.getState("A").dirty, true);
  await harness.enqueueNoteSave("A");
  assert.equal((await harness.storedNotes())[0].body, normalized);
  assert.equal(harness.foundation.getState("A").dirty, false);
});
test("ローカルMarkdownの実保存境界でも入力予約ではなく保存直前に安全化する", async () => {
  const figure = serializeImageBlock([{ id: "asset" }], "", "center", "normal", "figure");
  const duplicated = figure + "\n" + figure;
  const harness = createHarness({ initialNotes: [{ id: "A", title: "A", body: figure, revision: 0 }] });
  harness.edit("A", duplicated);
  harness.bodyInput("insertText");
  assert.equal(harness.state().figureNormalizationCalls, 0);
  await harness.performLocalWorkspaceSave("manual");
  assert.equal(harness.state().body, removeDuplicateFigureIds(duplicated).body);
  assert.equal((await harness.storedNotes())[0].body, harness.state().body);
});

test("Figure正規化は入力draftと保存予約のホットパスに置かず構造的inputだけで行う", () => {
  const draft = sourceBetween("function applyCurrentEditorDraft(", "function waitForNoteSave(");
  const schedule = sourceBetween("function scheduleSave(", "function captureUndoSnapshot(");
  const input = sourceBetween("function handleEditorTypingInput(", "function shouldForceUndoSnapshot(");
  const title = sourceBetween("function handleTitleTypingInput(", "function handleEditorTypingInput(");
  for (const source of [draft, schedule, title]) {
    assert.doesNotMatch(source, /normalizeEditorFigureIds|removeDuplicateFigureIds/);
  }
  assert.match(input, /if \(event\?\.inputType === "insertFromPaste" \|\| event\?\.inputType === "insertFromDrop"\) normalizeEditorFigureIds\(\);/);
  assert.match(sourceBetween("function saveCurrentDraftMirror(", "function scheduleDraftMirror("), /normalizeEditorFigureIdsBeforeSave\(noteId\)/);
  assert.match(sourceBetween("function enqueueNoteSave(", "function clearScheduledNoteSave("), /normalizeEditorFigureIdsBeforeSave\(noteId\)/);
});


test("ローカル保存開始の永続化失敗時はファイル書込みを開始しない", async () => {
  let writes = 0;
  const driver = createMemoryLocalFs({
    beforeClaimWriteIntent: async () => { throw new Error("synthetic intent write failed"); },
    beforeWriteFile: async () => { writes += 1; },
    beforeWriteJson: async () => { writes += 1; }
  });
  const harness = createHarness({ localFsDriver: driver });
  await assert.rejects(harness.performLocalWorkspaceSave("intent-failure"), /synthetic intent write failed/);
  assert.equal(writes, 0);
  assert.equal(driver.files.size, 0);
  assert.equal(driver.jsonFiles.size, 0);
  assert.equal(harness.state().localSaveState.status, "save-unknown");
  assert.equal(harness.state().localSaveState.pendingChanges, true);
});

test("途中で失敗したローカル保存の開始記録は別タブの保存を止める", async () => {
  let writes = 0;
  const driver = createMemoryLocalFs({
    beforeWriteFile: async () => {
      writes += 1;
      if (writes === 2) throw new Error("synthetic partial write");
    }
  });
  const firstTab = createHarness({ localFsDriver: driver });
  const secondTab = createHarness({ localFsDriver: driver });
  await assert.rejects(firstTab.performLocalWorkspaceSave("partial-write"), /synthetic partial write/);
  assert.equal(driver.files.size, 1);
  assert.equal(firstTab.state().localSaveState.status, "save-unknown");
  assert.equal(await secondTab.performLocalWorkspaceSave("blocked-retry"), false);
  assert.equal(writes, 2);
});

// Control the already-started batch writer; exercise the production completion,
// composition snapshot, undo history and scheduled save paths in the VM.
async function beginRenameBatchComposition(field, { initialBody = "[[* 旧題]]", compositionRecoveryFails = false } = {}) {
  const started = deferred(), release = deferred();
  const harness = createHarness({
    compositionRecoveryFails,
    initialNotes: [
      {id:"A",title:"旧題",body:"",revision:0,updatedAt:1},
      {id:"B",title:"参照元",body:initialBody,revision:0,updatedAt:1,bodyUpdatedAt:1}
    ],
    writer: async (value) => { if(Array.isArray(value)) { started.resolve(); await release.promise; } }
  });
  harness.edit("新題","");
  harness.scheduleSave();
  const write = harness.enqueueNoteSave("A");
  await started.promise;
  harness.openNote("B");
  harness.beginIME(field);
  return { harness, release, write, stored: async () => (await harness.storedNotes()).find(n=>n.id==="B") };
}

test("P2: 改名batch開始後の参照元タイトルIME確定でも保存済み本文は巻き戻らずUndo/Redoも合流済み", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("title");
  harness.edit("へんかん","[[* 旧題]]");
  release.resolve();
  await write;
  assert.equal(harness.state().title,"へんかん");
  assert.equal(harness.state().body,"[[* 旧題]]");
  assert.equal((await stored()).body,"[[* 新題]]");
  harness.forceMirror();
  assert.equal(harness.state().draftMirrorWrites.at(-1).body,"[[* 新題]]");
  assert.equal(harness.state().draftMirrorWrites.at(-1).title,"参照元");
  harness.edit("変換確定","[[* 旧題]]");
  await harness.endIME("title");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"変換確定");
  assert.equal((await stored()).body,"[[* 新題]]");
  assert.equal(harness.undoHistory().at(-1).body,"[[* 新題]]");
  harness.undoLastEdit();
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"参照元");
  assert.equal((await stored()).body,"[[* 新題]]");
  harness.redoLastEdit();
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"変換確定");
  assert.equal((await stored()).body,"[[* 新題]]");
});

test("P2: 改名batch開始後のタイトルIME取消で最新本文を再表示し次の通常入力でも維持", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("title");
  harness.edit("へんかん","[[* 旧題]]");
  release.resolve();
  await write;
  const revision = (await stored()).revision;
  harness.edit("参照元","[[* 旧題]]");
  await harness.endIME("title");
  assert.equal(harness.undoHistory().length,0);
  assert.equal(harness.state().body,"[[* 新題]]");
  assert.equal(harness.state().timers,0);
  assert.equal((await stored()).revision,revision);
  harness.genericEdit("title", "通常入力");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"通常入力");
  assert.equal((await stored()).body,"[[* 新題]]");
});

test("P2: 本文IME確定と同じ本文の改名リンクを両立し次の変換とUndo/Redoでも旧リンクを復活させない", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","へんかん [[* 旧題]]");
  release.resolve();
  await write;
  assert.equal(harness.state().body,"へんかん [[* 旧題]]");
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");
  harness.beginIME("body");
  harness.edit("参照元","次 [[* 新題]]");
  await harness.endIME("body");
  await harness.enqueueNoteSave("B");
  harness.undoLastEdit();
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");
  harness.undoLastEdit();
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"[[* 新題]]");
  harness.redoLastEdit();
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");
});

test("P2: 同じ本文の不明な競合は確定原稿を上書きせず別の回復原稿にする", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","へんかん [[* 旧題]]");
  release.resolve();
  await write;
  // Simulate an additional non-rename change already reflected in the model.
  const latest = {...await stored(),body:"別更新 [[* 新題]]"};
  harness.replaceStoredNote(latest);
  harness.liveNote("B").body = latest.body;
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  const conflict = harness.compositionConflict();
  assert.equal(conflict.preserved,true);
  assert.equal(conflict.recovery.draft.body,"確定 [[* 旧題]]");
  assert.equal(conflict.recovery.receipt.committedBody,"別更新 [[* 新題]]");
  assert.equal((await stored()).body,"別更新 [[* 新題]]");
  assert.equal(harness.undoHistory().length,0);
  await assert.rejects(harness.enqueueNoteSave("B"),/IME競合/);
  assert.equal((await stored()).body,"別更新 [[* 新題]]");
});

test("P2: IME確定が改名batch完了より先でも確定入力と改名結果を保持する", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  release.resolve();
  await write;
  assert.equal(harness.state().body,"確定 [[* 新題]]");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");
  assert.equal(harness.undoHistory().at(-1).body,"[[* 新題]]");
});

test("P2: 本文IME取消でも最新リンクを再投影し余分な保存・Undoを発生させない", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","一時 [[* 旧題]]");
  release.resolve();
  await write;
  const revision = (await stored()).revision;
  harness.edit("参照元","[[* 旧題]]");
  await harness.endIME("body");
  assert.equal(harness.state().body,"[[* 新題]]");
  assert.equal(harness.undoHistory().length,0);
  assert.equal(harness.state().timers,0);
  assert.equal((await stored()).revision,revision);
});

test("P2: 競合保全失敗時は確定原稿と利用者の入力を区別し通常の保存・切替を停止する", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body",{compositionRecoveryFails:true});
  harness.edit("参照元","へんかん [[* 旧題]]");
  release.resolve();
  await write;
  const latest = {...await stored(),body:"別更新 [[* 新題]]"};
  harness.replaceStoredNote(latest);
  harness.liveNote("B").body = latest.body;
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  assert.equal(harness.compositionConflict().preserved,false);
  assert.equal(harness.state().body,"確定 [[* 旧題]]");
  assert.equal(harness.state().draftMirrorWrites.at(-1).body,"確定 [[* 旧題]]");
  harness.openNote("A");
  assert.equal(harness.state().currentId,"B");
  harness.scheduleSave();
  await assert.rejects(harness.enqueueNoteSave("B"),/IME競合/);
  assert.equal((await stored()).body,"別更新 [[* 新題]]");
});

test("P2: 既存dirty本文の改名合流がタイトルIME中に完了しても変換DOMを触らず取消後にdirtyを保存", async () => {
  const started = deferred(), release = deferred();
  const harness = createHarness({
    initialNotes: [
      {id:"A",title:"旧題",body:"",revision:0,updatedAt:1},
      {id:"B",title:"参照元",body:"[[* 旧題]]",revision:0,updatedAt:1,bodyUpdatedAt:1}
    ],
    writer: async (value) => { if(Array.isArray(value)) { started.resolve(); await release.promise; } }
  });
  harness.edit("新題","");
  harness.scheduleSave();
  const write = harness.enqueueNoteSave("A");
  await started.promise;
  harness.openNote("B");
  harness.edit("参照元","確定済み追加 [[* 旧題]]");
  harness.scheduleSave();
  harness.beginIME("title");
  harness.edit("一時","確定済み追加 [[* 旧題]]");
  release.resolve();
  await write;
  assert.equal(harness.state().title,"一時");
  assert.equal(harness.state().body,"確定済み追加 [[* 旧題]]");
  assert.equal(harness.liveNote("B").body,"確定済み追加 [[* 新題]]");
  harness.edit("参照元","確定済み追加 [[* 旧題]]");
  await harness.endIME("title");
  assert.equal(harness.undoHistory().length,0);
  assert.equal(harness.state().body,"確定済み追加 [[* 新題]]");
  await harness.enqueueNoteSave("B");
  assert.equal((await harness.storedNotes()).find(n=>n.id==="B").body,"確定済み追加 [[* 新題]]");
});

test("IND-1 保全失敗: 変換中に同じrevisionのmirrorをflush済みでも確定原稿が退避される", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body",{compositionRecoveryFails:true});
  harness.edit("参照元","へんかん [[* 旧題]]");
  release.resolve(); await write;
  const previous = await stored();
  const latest = {...previous,body:"別更新 [[* 新題]]",revision:previous.revision+1,updatedAt:previous.updatedAt+1};
  harness.replaceStoredNote(latest);
  await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:latest.updatedAt});
  assert.equal(harness.liveNote("B").body,"別更新 [[* 新題]]");
  assert.equal(harness.forceMirror(),true); // visibilitychange while composing
  assert.equal(harness.state().draftMirrorWrites.at(-1).body,"別更新 [[* 新題]]");
  harness.edit("参照元","確定 [[* 旧題]]"); await harness.endIME("body");
  assert.equal(harness.compositionConflict().preserved,false);
  harness.forceMirror(); // pagehide, same generation
  assert.equal(harness.state().draftMirrorWrites.at(-1).body,"確定 [[* 旧題]]");
});

test("IND-2 バックグラウンド参照元の既存Undo履歴も改名batch後に旧リンクを復活させない",async()=>{
  const harness=createHarness({initialNotes:[{id:"A",title:"旧題",body:"",revision:0,updatedAt:1},{id:"B",title:"参照元",body:"[[* 旧題]]",revision:0,updatedAt:1}]});
  harness.openNote("B"); harness.beginIME("body");
  harness.edit("参照元","先行編集 [[* 旧題]]"); await harness.endIME("body"); await harness.enqueueNoteSave("B");
  harness.openNote("A"); harness.edit("新題",""); harness.scheduleSave(); await harness.enqueueNoteSave("A");
  assert.equal((await harness.storedNotes()).find(n=>n.id==="B").body,"先行編集 [[* 新題]]");
  harness.openNote("B"); harness.undoLastEdit(); await harness.enqueueNoteSave("B");
  assert.equal((await harness.storedNotes()).find(n=>n.id==="B").body,"[[* 新題]]");
});

test("IND-3 compositionend後の別task最終inputが元のDOM構造を投影しても旧リンクを復活させない",async()=>{
  const {harness,release,write,stored}=await beginRenameBatchComposition("body");
  harness.edit("参照元","仮 [[* 旧題]]"); release.resolve(); await write;
  await harness.endIME("body");
  assert.equal(harness.state().body,"仮 [[* 新題]]");
  // Inject a subsequent task's final value, not just a notification on the already-rebased DOM.
  await new Promise(resolve=>setImmediate(resolve));
  harness.edit("参照元","最終確定 [[* 旧題]]"); harness.bodyInput("insertFromComposition");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"最終確定 [[* 新題]]");
});

test("IND-4 保全失敗時に別windowの普通通知と改名通知で競合原稿を上書きしない",async()=>{
 const {harness,release,write,stored}=await beginRenameBatchComposition("body",{compositionRecoveryFails:true});
 harness.edit("参照元","一時 [[* 旧題]]"); release.resolve(); await write;
 const latest={...await stored(),body:"別更新 [[* 新題]]",updatedAt:Date.now()+1000};
 harness.replaceStoredNote(latest);
 await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:latest.updatedAt});
 assert.equal(harness.state().body,"一時 [[* 旧題]]");
 assert.equal(harness.liveNote("B").body,"別更新 [[* 新題]]");
 harness.edit("参照元","確定 [[* 旧題]]"); await harness.endIME("body");
 assert.equal(harness.compositionConflict().preserved,false);
 const newer={...latest,body:"別window再更新 [[* 最終題]]",revision:latest.revision+1,updatedAt:latest.updatedAt+1};
 harness.replaceStoredNote(newer);
 await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:newer.updatedAt});
 assert.equal(harness.state().body,"確定 [[* 旧題]]");
 await assert.rejects(harness.applyMemoLinkRenameSync({type:"memo-link-renamed",renameId:"ind-rename",targetNoteId:"A",oldTitle:"新題",newTitle:"最終題",resolvedSourceNoteIds:["B"],updatedAt:newer.updatedAt,revisions:{B:newer.revision}}),/IME競合/);
 harness.openNote("A"); assert.equal(harness.state().currentId,"B");
 assert.equal((await stored()).body,"別window再更新 [[* 最終題]]");
 assert.equal(harness.state().draftMirrorWrites.at(-1).body,"確定 [[* 旧題]]");
});

test("IND-5 別window改名通知をIME確定後に合流しUndoでも新題を維持",async()=>{
 const harness=createHarness({initialNotes:[{id:"A",title:"旧題",body:"",revision:0,updatedAt:1},{id:"B",title:"参照元",body:"[[* 旧題]]",revision:0,updatedAt:1}]});
 harness.openNote("B"); harness.beginIME("body"); harness.edit("参照元","仮 [[* 旧題]]");
 harness.replaceStoredNote({id:"B",title:"参照元",body:"[[* 新題]]",revision:1,updatedAt:20});
 await harness.applyMemoLinkRenameSync({type:"memo-link-renamed",renameId:"ind-external",targetNoteId:"A",oldTitle:"旧題",newTitle:"新題",resolvedSourceNoteIds:["B"],updatedAt:20,revisions:{B:1}});
 assert.equal(harness.state().body,"仮 [[* 旧題]]");
 harness.edit("参照元","確定 [[* 旧題]]"); await harness.endIME("body");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await harness.storedNotes()).find(n=>n.id==="B").body,"確定 [[* 新題]]");
 harness.undoLastEdit(); await harness.enqueueNoteSave("B");
 assert.equal((await harness.storedNotes()).find(n=>n.id==="B").body,"[[* 新題]]");
});

test("IND-6 同revisionの競合mirror初回書込み失敗後もpagehideで再試行し競合ID・題名・本文を退避", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body",{compositionRecoveryFails:true});
  harness.edit("参照元","へんかん [[* 旧題]]");
  release.resolve(); await write;
  const previous = await stored();
  const latest = {...previous,body:"別更新 [[* 新題]]",revision:previous.revision+1,updatedAt:previous.updatedAt+1};
  harness.replaceStoredNote(latest);
  await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:latest.updatedAt});
  assert.equal(harness.forceMirror(),true);
  const ordinary = harness.mirrorPayload();
  harness.failNextMirror();
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  assert.equal(harness.mirrorPayload().body,ordinary.body);
  assert.equal(harness.compositionConflict().preserved,false);
  assert.equal(harness.forceMirror(),true);
  const recovered = harness.mirrorPayload();
  assert.equal(recovered.title,"参照元");
  assert.equal(recovered.body,"確定 [[* 旧題]]");
  assert.equal(recovered.conflictRequestId,harness.compositionConflict().recovery.draft.requestId);
  assert.notEqual(recovered.conflictRequestId,ordinary.conflictRequestId);
  assert.equal(Object.hasOwn(recovered,"conflictBase"),false);
  assert.equal(harness.forceMirror(),false);
  assert.deepEqual(await stored(),latest);
});

test("IND-7 後着確定inputからのUndo/Redoでも旧リンクを復活させず通常入力は変換扱いしない", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","仮 [[* 旧題]]");
  release.resolve(); await write;
  harness.edit("参照元","[[* 旧題]]");
  await harness.endIME("body");
  assert.equal(harness.undoHistory().length,0);
  harness.edit("参照元","確定 [[* 旧題]]");
  harness.bodyInput("insertFromComposition");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");
  assert.equal(harness.undoHistory().length,1);
  harness.undoLastEdit(); await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"[[* 新題]]");
  harness.redoLastEdit(); await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]]");

  harness.genericEdit("body", "確定 [[* 新題]] と意図的な [[* 旧題]]");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]] と意図的な [[* 旧題]]");
});

test("IND-8 後着inputと同一フィールドの未知な外部変更が衝突したら競合保全へ渡す", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","仮 [[* 旧題]]");
  release.resolve(); await write;
  harness.edit("参照元","[[* 旧題]]");
  await harness.endIME("body");
  const latest = {...await stored(),body:"別更新 [[* 新題]]",revision:(await stored()).revision+1,updatedAt:(await stored()).updatedAt+1};
  harness.replaceStoredNote(latest);
  await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:latest.updatedAt});
  harness.edit("参照元","最終確定 [[* 旧題]]");
  harness.bodyInput("insertFromComposition");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(harness.compositionConflict().preserved,true);
  assert.equal(harness.compositionConflict().recovery.draft.body,"最終確定 [[* 旧題]]");
  assert.deepEqual(await stored(),latest);
  await assert.rejects(harness.enqueueNoteSave("B"),/IME競合/);
});

test("IND-9 後着タイトル確定は別更新された本文を保持しUndoも最新本文を維持", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("title");
  harness.edit("仮","[[* 旧題]]");
  release.resolve(); await write;
  harness.edit("参照元","[[* 旧題]]");
  await harness.endIME("title");
  const previous = await stored();
  const latest = {...previous,body:"追加更新 [[* 新題]]",revision:previous.revision+1,updatedAt:previous.updatedAt+1};
  harness.replaceStoredNote(latest);
  await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:latest.updatedAt});
  harness.edit("最終確定","[[* 新題]]");
  harness.titleInput("insertFromComposition");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"最終確定");
  assert.equal((await stored()).body,"追加更新 [[* 新題]]");
  harness.undoLastEdit(); await harness.enqueueNoteSave("B");
  assert.equal((await stored()).title,"参照元");
  assert.equal((await stored()).body,"追加更新 [[* 新題]]");
});

test("IND-10 後着の重複通知は追加保存を作らずその後の通常入力を誤って改名しない", async () => {
  const {harness,release,write,stored} = await beginRenameBatchComposition("body");
  harness.edit("参照元","仮 [[* 旧題]]");
  release.resolve(); await write;
  harness.edit("参照元","確定 [[* 旧題]]");
  await harness.endIME("body");
  await harness.enqueueNoteSave("B");
  const first = await stored();
  harness.bodyInput("insertFromComposition");
  await harness.enqueueNoteSave("B");
  assert.deepEqual(await stored(),first);
  assert.equal(harness.undoHistory().length,1);
  harness.genericEdit("body", "確定 [[* 新題]] と意図的な [[* 旧題]]");
  await harness.enqueueNoteSave("B");
  assert.equal((await stored()).body,"確定 [[* 新題]] と意図的な [[* 旧題]]");
});

test("IND-11 ordinary IME: late explicit commit must have one undo", async () => {
 const h=createHarness({initialNotes:[{id:"B",title:"Note",body:"Initial",revision:0,updatedAt:1}]});
 h.openNote("B"); h.beginIME("body"); await h.endIME("body");
 h.beforeInput("insertFromComposition"); h.edit("Note","Initial Final"); h.bodyInput("insertFromComposition");
 await h.enqueueNoteSave("B");
 assert.equal((await h.storedNotes()).find(n=>n.id==="B").body,"Initial Final");
 assert.equal(h.undoHistory().length,1,"missing pre-composition undo snapshot");
});
test("generic late input preserves external committed body and recovery candidate", async () => {
 const h=createHarness({initialNotes:[{id:"B",title:"Note",body:"Initial",revision:0,updatedAt:1}]});
 h.openNote("B"); h.beginIME("body"); await h.endIME("body");
 const external={id:"B",title:"Updated",body:"External",revision:1,updatedAt:1000};
 h.replaceStoredNote(external);
 await h.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:external.updatedAt});
 h.edit("Updated","Initial");
 h.genericEdit("body","Initial Final");
 await Promise.resolve(); await Promise.resolve();
 assert.equal((await h.storedNotes()).find(n=>n.id==="B").body,"External");
 assert.equal(h.compositionConflict().recovery.draft.body,"Initial Final");
 assert.equal(h.compositionConflict().recovery.draft.title,"Updated");
});
test("explicit late input after generic conflict preserves a distinct candidate once", async () => {
 const h=createHarness({initialNotes:[{id:"B",title:"Note",body:"Initial",revision:0,updatedAt:1}]});
 h.openNote("B"); h.beginIME("body"); await h.endIME("body");
 const external={id:"B",title:"Updated",body:"External",revision:1,updatedAt:1000};
 h.replaceStoredNote(external);
 await h.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:external.updatedAt});
 h.edit("Updated","Initial");
 h.genericEdit("body","First candidate");
 await Promise.resolve(); await Promise.resolve();
 const first=h.compositionConflict().recovery.draft.requestId;
 h.edit("Updated","Final candidate");
 h.bodyInput("insertCompositionText");
 await Promise.resolve(); await Promise.resolve();
 const final=h.compositionConflict().recovery.draft.requestId;
 assert.notEqual(final,first);
 assert.equal(h.compositionConflict().recovery.draft.body,"Final candidate");
 h.bodyInput("insertCompositionText");
 assert.equal(h.compositionConflict().recovery.draft.requestId,final);
 assert.equal((await h.storedNotes()).find(n=>n.id==="B").body,"External");
});
test("IND-12 ordinary IME: late explicit final must preserve competing stored external body", async () => {
 const h=createHarness({initialNotes:[{id:"B",title:"Note",body:"Initial",revision:0,updatedAt:1}]});
 h.openNote("B"); h.beginIME("body"); await h.endIME("body");
 const external={id:"B",title:"Note",body:"External",revision:1,updatedAt:1000};
 h.replaceStoredNote(external);
 await h.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:external.updatedAt});
 assert.equal(h.liveNote("B").body,"External");
 h.beforeInput("insertFromComposition"); h.edit("Note","Initial Final"); h.bodyInput("insertFromComposition");
 try {await h.enqueueNoteSave("B")} catch {}
 assert.equal((await h.storedNotes()).find(n=>n.id==="B").body,"External","external committed body overwritten");
 assert.equal(h.compositionConflict()?.recovery?.draft?.body,"Initial Final");
});
test("IND-13 ordinary IME: body-only late explicit final must preserve competing untouched title", async () => {
 const h=createHarness({initialNotes:[{id:"B",title:"Note",body:"Initial",revision:0,updatedAt:1}]});
 h.openNote("B"); h.beginIME("body"); await h.endIME("body");
 const external={id:"B",title:"External",body:"Initial",revision:1,updatedAt:1000};
 h.replaceStoredNote(external);
 await h.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:external.updatedAt});
 assert.equal(h.liveNote("B").title,"External");
 h.beforeInput("insertFromComposition"); h.edit("Note","Initial Final"); h.bodyInput("insertFromComposition");
 try {await h.enqueueNoteSave("B")} catch {}
 assert.equal((await h.storedNotes()).find(n=>n.id==="B").title,"External","external untouched title overwritten");
});

test("IND-14 first compositionend conflict must retain later real IME final draft", async () => {
 const {harness,release,write,stored}=await beginRenameBatchComposition("body");
 harness.edit("参照元","仮 [[* 旧題]]"); release.resolve(); await write;
 const previous=await stored();
 const external={...previous,body:"別変更 [[* 新題]]",revision:previous.revision+1,updatedAt:previous.updatedAt+1};
 harness.replaceStoredNote(external);
 await harness.refreshMemoFromOtherWindow({type:"memo-changed",memoId:"B",updatedAt:external.updatedAt});
 await harness.endIME("body");
 assert.equal(harness.compositionConflict().recovery.draft.body,"仮 [[* 旧題]]");
 const priorId=harness.compositionConflict().recovery.draft.requestId;
 // A final explicit notification may arrive after the first end projection. Observe rather than claim browser behavior.
 harness.edit("参照元","真の確定 [[* 旧題]]");
 harness.bodyInput("insertFromComposition");
 await Promise.resolve(); await Promise.resolve();
 assert.equal(harness.compositionConflict().recovery.draft.body,"真の確定 [[* 旧題]]");
 const finalId=harness.compositionConflict().recovery.draft.requestId;
 assert.notEqual(finalId,priorId);
 assert.deepEqual(await stored(),external);
 assert.equal(harness.mirrorPayload().body,"真の確定 [[* 旧題]]");
 harness.bodyInput("insertFromComposition");
 assert.equal(harness.compositionConflict().recovery.draft.requestId,finalId);
 assert.deepEqual(await stored(),external);
});
