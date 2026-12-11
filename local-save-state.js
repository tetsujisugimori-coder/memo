(function initLocalSaveState(globalScope) {
  "use strict";

  const statusTimeUtils = typeof module !== "undefined" && module.exports
    ? require("./status-time-utils.js")
    : globalScope?.MemoNexusStatusTimeUtils;
  if (!statusTimeUtils?.timestampValue) throw new Error("MemoNexusStatusTimeUtils is required");
  const { timestampValue } = statusTimeUtils;

  const STATUS_LABELS = Object.freeze({
    unconfigured: "未設定",
    saving: "保存中",
    saved: "実ファイルへ保存済み",
    "connected-unverified": "接続済み・実ファイル未照合",
    pending: "実ファイルへの保存待ち",
    "permission-checking": "権限確認中",
    "permission-timeout": "権限確認タイムアウト",
    "save-unknown": "保存結果不明",
    "permission-required": "再接続が必要",
    conflict: "確認が必要",
    error: "保存失敗",
    unsupported: "非対応"
  });

  function createLocalSaveState(overrides = {}) {
    const status = Object.prototype.hasOwnProperty.call(STATUS_LABELS, overrides.status)
      ? overrides.status
      : "unconfigured";
    return {
      status,
      lastAttemptAt: overrides.lastAttemptAt || null,
      lastSuccessAt: overrides.lastSuccessAt || null,
      pendingChanges: Boolean(overrides.pendingChanges),
      directoryName: String(overrides.directoryName || ""),
      errorCode: String(overrides.errorCode || ""),
      errorMessage: String(overrides.errorMessage || ""),
      requiresUserAction: Boolean(overrides.requiresUserAction)
    };
  }

  function transitionLocalSaveState(current, status, patch = {}, now = Date.now()) {
    const next = createLocalSaveState({ ...current, ...patch, status });
    if (["saving", "error", "conflict", "permission-required", "permission-checking", "permission-timeout", "save-unknown"].includes(status)) next.lastAttemptAt = patch.lastAttemptAt || now;
    if (status === "saved") {
      next.lastSuccessAt = patch.lastSuccessAt || now;
      next.pendingChanges = false;
      next.errorCode = "";
      next.errorMessage = "";
      next.requiresUserAction = false;
    }
    if (status === "pending") next.pendingChanges = true;
    if (["permission-required", "permission-timeout", "save-unknown", "conflict", "error"].includes(status)) next.requiresUserAction = true;
    return next;
  }

  function resolveLocalScanState(current, candidates = []) {
    // The Markdown scan cannot clear a conflict in the planned output paths.
    if (current?.status === "conflict" && current.errorCode === "local-output-conflict") return null;
    const types = new Set(candidates.map((candidate) => candidate?.classification?.type));
    const hasConflict = types.has("conflict");
    const hasRestore = types.has("restore");
    if (hasConflict || hasRestore) {
      if (hasConflict && current?.status === "conflict" && current?.errorCode === "conflict-held") {
        return {
          status: "conflict",
          patch: {
            errorCode: "conflict-held",
            errorMessage: current.errorMessage || "競合を保留しています。どちらを残すか選ぶまで自動上書きしません。",
            requiresUserAction: true
          }
        };
      }
      return hasConflict
        ? {
            status: "conflict",
            patch: {
              errorCode: "external-conflict",
              errorMessage: "Memo-Nexusが最後に保存した後でローカルMarkdownが変更されています。内容を確認してください。",
              requiresUserAction: true
            }
          }
        : {
            status: "conflict",
            patch: {
              errorCode: "restore-candidate",
              errorMessage: "ローカルに復元の確認が必要なMarkdownがあります。内容を確認してください。",
              requiresUserAction: true
            }
          };
    }

    if (current?.status !== "conflict") return null;
    const status = current.pendingChanges || !current.lastSuccessAt ? "pending" : "connected-unverified";
    return {
      status,
      patch: {
        lastSuccessAt: current.lastSuccessAt,
        errorCode: "",
        errorMessage: "",
        requiresUserAction: false
      }
    };
  }

  function shouldResumeLocalSaveAfterScan({ enabled, hasDirectory, state, candidates = [] } = {}) {
    const hasBlockingCandidate = candidates.some((candidate) => ["restore", "conflict"].includes(candidate?.classification?.type));
    const protectedStatus = ["unconfigured", "saving", "permission-checking", "permission-timeout", "save-unknown", "permission-required", "conflict", "error", "unsupported"].includes(state?.status);
    return Boolean(enabled && hasDirectory && !hasBlockingCandidate && state?.pendingChanges && !protectedStatus);
  }

  function classifyLocalSaveFailure(error) {
    if (error?.code === "local-output-conflict") {
      return { status: "conflict", errorCode: error.code, errorMessage: error.message };
    }
    if (error?.code === "conflict") {
      return {
        status: "conflict",
        errorCode: "external-conflict",
        errorMessage: error?.message || "Memo-Nexusが最後に保存した後でローカルMarkdownが変更されています。内容を確認してください。"
      };
    }
    if (["NotAllowedError", "SecurityError"].includes(error?.name) || error?.code === "permission") {
      return {
        status: "permission-required",
        errorCode: "permission",
        errorMessage: error?.message || "保存先への権限が失われました。再接続してください。"
      };
    }
    return {
      status: "error",
      errorCode: error?.name || error?.code || "write",
      errorMessage: error?.message || String(error)
    };
  }

  function resolveDisplayedCreatedAt(note) {
    if (timestampValue(note?.createdAt) !== null) return note.createdAt;
    if (timestampValue(note?.localCreatedAt) !== null) return note.localCreatedAt;
    return null;
  }

  function applyLocalSaveSuccess(note, savedAt = new Date().toISOString()) {
    const normalizedSavedAt = new Date(savedAt).toISOString();
    return {
      ...note,
      createdAt: note?.createdAt,
      localCreatedAt: note?.localCreatedAt || normalizedSavedAt,
      localSavedAt: normalizedSavedAt
    };
  }

  function localSaveLabel(status) {
    return STATUS_LABELS[status] || STATUS_LABELS.error;
  }

  const api = {
    STATUS_LABELS, applyLocalSaveSuccess, classifyLocalSaveFailure, createLocalSaveState, localSaveLabel,
    resolveDisplayedCreatedAt, resolveLocalScanState, shouldResumeLocalSaveAfterScan,
    transitionLocalSaveState
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.MemoNexusLocalSaveState = api;
})(typeof window !== "undefined" ? window : globalThis);
