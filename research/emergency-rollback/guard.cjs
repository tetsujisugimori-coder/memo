"use strict";
// Research prototype. This module is not connected to Memo-Nexus writes.
const crypto = require("node:crypto");
function digest(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function valid(record) {
  return record && Number.isSafeInteger(record.generation) && record.generation >= 0 &&
    typeof record.parent === "string" && typeof record.commitId === "string" && !!record.commitId &&
    typeof record.payload === "string" && record.hash === digest(record.payload);
}
function evaluate({ current, receipt, witness, expectedParent, writerEpoch, activeEpoch }) {
  if (!Number.isSafeInteger(writerEpoch) || writerEpoch !== activeEpoch) return "OLD_WRITER_BLOCKED";
  if (!valid(current) || !receipt || !witness || witness.authenticated !== true || witness.fresh !== true || !valid(witness.head)) return "UNKNOWN";
  const head = witness.head;
  if (receipt.generation !== current.generation || receipt.hash !== current.hash || receipt.commitId !== current.commitId) return "UNKNOWN";
  if (head.generation !== current.generation || head.hash !== current.hash || head.commitId !== current.commitId || head.parent !== current.parent) return "CONFLICT_OR_ROLLBACK";
  if (expectedParent !== current.commitId) return "STALE_REQUEST";
  return "ELIGIBLE_FOR_ATOMIC_CAS";
}
async function save({ input, compareAndCommit, rescue }) {
  const decision = evaluate(input);
  if (decision !== "ELIGIBLE_FOR_ATOMIC_CAS") {
    try { const id = await rescue(); return { decision, rescue: "RESCUED", id }; }
    catch (error) { return { decision, rescue: "FAILED", error: String(error.message || error) }; }
  }
  // The adapter must independently verify epoch, parent, authenticated witness and
  // fence all writers atomically. A standalone read followed by a write is unsafe.
  if (typeof compareAndCommit !== "function") return { decision: "UNKNOWN", rescue: "NOT_ATTEMPTED" };
  return { decision: "DELEGATED_TO_ADAPTER", result: await compareAndCommit(input) };
}
module.exports = { digest, evaluate, save };
