(function (scope) {
  "use strict";
  const key = "memo-nexus-state-capture-v1";
  let joined;
  function join(signal) {
    if (!scope.navigator?.locks) return Promise.resolve();
    if (joined) return joined;
    joined = new Promise((resolve, reject) => {
      // Retain the shared lock until the browser destroys this normal document.
      scope.navigator.locks
        .request(key, { mode: "shared", ifAvailable: true }, (lock) => {
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          if (!lock) {
            reject(
              new Error("バックアップを取得中です。完了後に再起動してください"),
            );
            return;
          }
          resolve();
          return new Promise(() => {});
        })
        .catch(reject);
    }).catch((error) => {
      joined = undefined;
      throw error;
    });
    return joined;
  }
  function capture(work) {
    if (!scope.navigator?.locks) return work(false);
    return scope.navigator.locks.request(
      key,
      { mode: "exclusive", ifAvailable: true },
      (lock) => work(Boolean(lock)),
    );
  }
  scope.MemoNexusSnapshotLock = { join, capture };
})(globalThis);
