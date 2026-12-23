// Synthetic-only protocol model: neither an authorization boundary nor an app adapter.
const { createHash, randomUUID } = require('node:crypto');

function hash(data) { return createHash('sha256').update(data).digest('hex'); }
function validHead(h) {
  return !!h && Number.isSafeInteger(h.generation) && h.generation >= 0 &&
    typeof h.commitId === 'string' && h.commitId.length > 0 &&
    typeof h.hash === 'string' && /^[0-9a-f]{64}$/.test(h.hash);
}
function sameHead(a, b) {
  return validHead(a) && validHead(b) && a.generation === b.generation &&
    a.commitId === b.commitId && a.hash === b.hash;
}

// The ledger read is assumed authenticated and fresh by its adapter. A stale but
// internally consistent response cannot be recognized without a trusted witness.
async function guardedCommit({ clientVersion, requiredVersion, expected, payload, ledger, data }) {
  if (clientVersion !== requiredVersion) return { ok: false, reason: 'OLD_CLIENT' };
  if (!validHead(expected)) return { ok: false, reason: 'UNKNOWN_EXPECTED' };
  let observed;
  try { observed = await ledger.readFresh(); } catch { return { ok: false, reason: 'UNKNOWN_LEDGER' }; }
  if (!observed || observed.fresh !== true || !validHead(observed.head)) return { ok: false, reason: 'UNKNOWN_LEDGER' };
  if (!sameHead(expected, observed.head)) return { ok: false, reason: 'LEDGER_MISMATCH' };
  let current;
  try { current = await data.read(); } catch { return { ok: false, reason: 'UNKNOWN_DATA', preserveDraft: true }; }
  if (!current || !sameHead(expected, current.head) || hash(current.payload) !== current.head.hash) {
    return { ok: false, reason: 'DATA_MISMATCH' };
  }
  const next = { generation: expected.generation + 1, parentCommitId: expected.commitId, commitId: randomUUID(), hash: hash(payload) };
  // This model demands CAS *inside* the data store. A read-then-write adapter is unsafe.
  // It intentionally does not publish a ledger update or claim a distributed transaction.
  let result;
  try { result = await data.compareAndSet(expected, { head: next, payload }); }
  catch { return { ok: false, reason: 'COMMIT_UNKNOWN', candidate: next, preserveDraft: true, recheckRequired: true }; }
  return result ? { ok: true, head: next, state: 'COMMITTED_LEDGER_NOT_UPDATED' } : { ok: false, reason: 'CONFLICT' };
}

// Store must offer atomic insert-if-absent. Never report rescue success on failure.
async function rescueDraft(store, draft, id = randomUUID()) {
  try {
    const item = { id, draft, hash: hash(draft), createdAt: new Date().toISOString() };
    if (!await store.insertIfAbsent(id, item)) return { ok: false, reason: 'ALREADY_EXISTS' };
    return { ok: true, id };
  } catch (error) { return { ok: false, reason: 'RESCUE_FAILED', detail: String(error.message || error) }; }
}
module.exports = { hash, sameHead, guardedCommit, rescueDraft };
