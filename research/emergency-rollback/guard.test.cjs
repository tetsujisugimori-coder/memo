"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { digest, evaluate, save } = require("./guard.cjs");
const { createRescue } = require("./rescue.cjs");
function setup() {
  const current = { generation: 5, parent: "4", commitId: "5", payload: "abc", hash: digest("abc") };
  return { current, receipt: { generation: 5, hash: current.hash, commitId: "5" }, witness: { authenticated: true, fresh: true, head: { ...current } }, expectedParent: "5", writerEpoch: 2, activeEpoch: 2 };
}
test("matching data is only eligible for CAS", () => assert.equal(evaluate(setup()), "ELIGIBLE_FOR_ATOMIC_CAS"));
test("old writer and stale request fail closed", () => { const x = setup(); x.writerEpoch = 1; assert.equal(evaluate(x), "OLD_WRITER_BLOCKED"); x.writerEpoch = 2; x.expectedParent = "4"; assert.equal(evaluate(x), "STALE_REQUEST"); });
test("missing, corrupted, or stale witness blocks", () => { for (const w of [null, { authenticated: true, fresh: false }, { authenticated: true, fresh: true, head: {} }]) { const x = setup(); x.witness = w; assert.equal(evaluate(x), "UNKNOWN"); } });
test("rollback, forged hash and branch block", () => { let x = setup(); x.witness.head.generation++; assert.equal(evaluate(x), "CONFLICT_OR_ROLLBACK"); x = setup(); x.current.payload = "tamper"; assert.equal(evaluate(x), "UNKNOWN"); x = setup(); x.witness.head.commitId = "branch"; assert.equal(evaluate(x), "CONFLICT_OR_ROLLBACK"); });
test("blocked save never calls adapter and reports rescue failure", async () => { const x = setup(); x.witness = null; let writes = 0; const r = await save({ input: x, compareAndCommit: () => writes++, rescue: () => { throw Error("quota"); } }); assert.equal(writes, 0); assert.equal(r.rescue, "FAILED"); });
test("rescue coexists, readback, collision, export and capacity error", () => { const m = new Map(); const s = { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.has(k) ? m.get(k) : null, setItem: (k,v) => m.set(k,v) }; let n = 0; const r = createRescue(s, () => String(++n)); r.put("a"); r.put("b"); assert.deepEqual(r.list().map(x => x.draft), ["a", "b"]); assert.equal(JSON.parse(r.exportJSON()).length, 2); assert.throws(() => createRescue(s, () => "1").put("overwrite")); s.setItem = () => { throw Error("quota"); }; assert.throws(() => r.put("c"), /quota/); });
