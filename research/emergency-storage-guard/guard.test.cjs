const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hash, sameHead, guardedCommit, rescueDraft } = require('./guard.cjs');
function setup() {
  let value = { head: { generation: 2, commitId: 'c2', hash: hash('saved') }, payload: 'saved' };
  const expected = structuredClone(value.head);
  const data = { read: async () => structuredClone(value), compareAndSet: async (old, next) => {
    if (!sameHead(old, value.head)) return false; value = structuredClone(next); return true;
  }};
  return { expected, data, ledger: { readFresh: async () => ({ fresh: true, head: expected }) }, clientVersion: 2, requiredVersion: 2, payload: 'new' };
}
test('matching independent witness and CAS commit once', async () => {
  const x = setup(); const r = await guardedCommit(x); assert.equal(r.ok, true);
  assert.equal(r.head.parentCommitId, x.expected.commitId); assert.equal(r.head.generation, 3);
  assert.equal((await guardedCommit(x)).reason, 'DATA_MISMATCH');
});
test('old client refused', async () => { const x = setup(); x.clientVersion = 1; assert.equal((await guardedCommit(x)).reason, 'OLD_CLIENT'); });
test('unreachable, stale, malformed witness all fail closed', async () => {
  for (const readFresh of [async () => { throw Error('offline'); }, async () => ({ fresh: false }), async () => ({ fresh: true, head: {} })]) {
    const x = setup(); x.ledger.readFresh = readFresh; assert.equal((await guardedCommit(x)).reason, 'UNKNOWN_LEDGER');
  }
});
test('rollback, different hash and different commit refused', async () => {
  for (const change of [{ generation: 1 }, { hash: hash('other') }, { commitId: 'other' }]) {
    const x = setup(); const old = x.ledger.readFresh; x.ledger.readFresh = async () => ({ ...(await old()), head: { ...x.expected, ...change } });
    assert.equal((await guardedCommit(x)).reason, 'LEDGER_MISMATCH');
  }
});
test('data corruption refused and racing CAS rejected', async () => {
  const x = setup(); const read = x.data.read; x.data.read = async () => ({ ...(await read()), payload: 'broken' });
  assert.equal((await guardedCommit(x)).reason, 'DATA_MISMATCH');
  const y = setup(); y.data.compareAndSet = async () => false; assert.equal((await guardedCommit(y)).reason, 'CONFLICT');
});
test('read failure stops before CAS and asks to preserve draft', async () => {
  const x = setup(); let writes = 0;
  x.data.read = async () => { throw Error('offline'); };
  x.data.compareAndSet = async () => { writes++; return true; };
  const r = await guardedCommit(x);
  assert.equal(r.reason, 'UNKNOWN_DATA'); assert.equal(r.preserveDraft, true); assert.equal(writes, 0);
});
test('lost CAS reply remains unknown even if commit already took effect', async () => {
  const x = setup(); const cas = x.data.compareAndSet;
  x.data.compareAndSet = async (old, next) => { assert.equal(await cas(old, next), true); throw Error('reply lost'); };
  const r = await guardedCommit(x);
  assert.equal(r.reason, 'COMMIT_UNKNOWN'); assert.equal(r.preserveDraft, true); assert.equal(r.recheckRequired, true);
  assert.equal((await x.data.read()).head.commitId, r.candidate.commitId);
});
test('lost CAS reply remains unknown even if commit did not take effect', async () => {
  const x = setup(); x.data.compareAndSet = async () => { throw Error('reply lost'); };
  const r = await guardedCommit(x);
  assert.equal(r.reason, 'COMMIT_UNKNOWN'); assert.equal(r.recheckRequired, true);
  assert.equal((await x.data.read()).head.commitId, x.expected.commitId);
});
test('rescue retains distinct drafts and reports duplicate and quota failure', async () => {
  const items = new Map(); const store = { insertIfAbsent: async (id, item) => { if (items.has(id)) return false; items.set(id, item); return true; } };
  assert.equal((await rescueDraft(store, 'one', '1')).ok, true);
  assert.equal((await rescueDraft(store, 'two', '2')).ok, true);
  assert.equal((await rescueDraft(store, 'overwrite', '1')).reason, 'ALREADY_EXISTS');
  assert.equal(items.get('1').draft, 'one'); assert.equal(items.get('2').draft, 'two');
  assert.equal((await rescueDraft({ insertIfAbsent: async () => { throw Error('quota'); } }, 'x')).reason, 'RESCUE_FAILED');
});
