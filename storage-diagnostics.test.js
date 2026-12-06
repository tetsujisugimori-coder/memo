"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectStorage, inspectBackup } = require("./storage-diagnostics");

function isolated(engine, serviceWorker = null) {
  const globals = {
    location: { hostname: "127.0.0.1" },
    indexedDB: engine,
    navigator: { serviceWorker }
  };
  globals.top = globals.self = globals;
  return globals;
}

test("DBの存在、版、Service Workerの条件が成立しない場合は開かない", async () => {
  for (const [list, worker, reason] of [
    [[], null, "DATABASE_MISSING"],
    [null, null, "DATABASE_LIST_UNAVAILABLE"],
    [[{ name: "memo-nexus", version: 6 }], null, "SCHEMA_VERSION_MISMATCH"],
    [[], { controller: {}, getRegistrations: () => [] }, "SERVICE_WORKER_SCOPE"],
    [[], { controller: null, getRegistrations: () => [{}] }, "SERVICE_WORKER_SCOPE"]
  ]) {
    let opens = 0;
    const engine = { open() { opens += 1; } };
    if (list) engine.databases = async () => list;
    const result = await inspectStorage({ globals: isolated(engine, worker), signal: new AbortController().signal });
    assert.equal(result.status, "BLOCKED");
    assert.equal(result.reason, reason);
    assert.equal(opens, 0);
  }
});

test("隔離オリジン以外ではDB一覧にも接続しない", async () => {
  let requests = 0;
  const globals = isolated({ databases() { requests += 1; } });
  globals.location.hostname = "example.com";
  const result = await inspectStorage({ globals, signal: new AbortController().signal });
  assert.equal(result.reason, "ISOLATED_ORIGIN_REQUIRED");
  assert.equal(requests, 0);
});

test("DB一覧の観測中にService Workerが登録された場合は接続しない", async () => {
  const registrations = [];
  let opens = 0;
  const worker = { controller: null, getRegistrations: () => [...registrations] };
  const engine = {
    databases: async () => {
      registrations.push({});
      return [{ name: "memo-nexus", version: 7 }];
    },
    open() { opens += 1; }
  };
  const result = await inspectStorage({ globals: isolated(engine, worker), signal: new AbortController().signal });
  assert.equal(result.reason, "SERVICE_WORKER_SCOPE");
  assert.equal(opens, 0);
});

test("一覧取得後にDBが消えた場合は作成トランザクションを中止する", async () => {
  let aborts = 0;
  const request = { transaction: { abort() { aborts += 1; } } };
  const engine = {
    databases: async () => [{ name: "memo-nexus", version: 7 }],
    open() { queueMicrotask(() => request.onupgradeneeded()); return request; }
  };
  const result = await inspectStorage({ globals: isolated(engine), signal: new AbortController().signal });
  assert.equal(result.reason, "UPGRADE_ABORTED");
  assert.equal(aborts, 1);
});

test("接続阻害の解除後に到着した接続を閉じ、読取を継続しない", async () => {
  let closes = 0;
  const request = { result: { version: 7, close() { closes += 1; } } };
  const engine = {
    databases: async () => [{ name: "memo-nexus", version: 7 }],
    open() { queueMicrotask(() => request.onblocked()); return request; }
  };
  const result = await inspectStorage({ globals: isolated(engine), signal: new AbortController().signal });
  assert.equal(result.reason, "CONNECTION_BLOCKED");
  request.onsuccess();
  assert.equal(closes, 1);
});

test("期限切れ・取消時は遅延した一覧取得の後にDBを開かない", async () => {
  for (const reason of ["TIMEOUT", "USER_CANCELLED", "VISIBILITY_CHANGED", "PAGE_EXIT"]) {
    const controller = new AbortController();
    let release;
    let opens = 0;
    const engine = {
      databases: () => new Promise((resolve) => { release = resolve; }),
      open() { opens += 1; }
    };
    const result = inspectStorage({ globals: isolated(engine), signal: controller.signal });
    await Promise.resolve();
    controller.abort(reason);
    assert.equal((await result).reason, reason);
    release([{ name: "memo-nexus", version: 7 }]);
    await Promise.resolve();
    assert.equal(opens, 0);
  }
});

test("緊急JSONは許可した件数のみ返し、原稿や秘密値を結果に含めない", async () => {
  const original = { format: "memo-nexus-emergency-readonly", version: 1, draftRaw: "draft-secret",
    statuses: { notes: "collected", "local-config": "collected", attachments: "attachment-secret" },
    stores: { notes: [{ title: "title-secret", body: "body-secret" }], "local-config": [{ value: "token-secret" }] }
  };
  const result = await inspectBackup(new File([JSON.stringify(original)], "PRIVATE.json"));
  assert.equal(result.status, "INVENTORY_ONLY");
  assert.deepEqual(result.stores.notes, { status: "collected", count: 1 });
  assert.equal(result.stores.attachments.status, "UNKNOWN");
  assert.doesNotMatch(JSON.stringify(result), /secret|PRIVATE|local-config/);
});
