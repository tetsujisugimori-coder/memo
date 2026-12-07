import { decode, same, sha } from "../backup-workspace/archive.js";
import { checkTransition, createIdentity, createPacket, inspectPacket, PacketError, packetLimit, readPolicy } from "./protocol.js";

const database = "memo-nexus-isolated-sync-v1";
const names = ["control", "events", "sequences", "quarantine"];
const load = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(db, stores, mode, run) {
  const tx = mode === "readwrite"
    ? db.transaction(stores, mode, { durability: "strict" })
    : db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new PacketError("transaction-aborted"));
  });
  try {
    const result = await run(tx);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* The transaction may already have aborted. */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function openSync() {
  const request = indexedDB.open(database, 1);
  request.onupgradeneeded = () => {
    for (const name of names) request.result.createObjectStore(name);
  };
  const db = await load(request);
  db.onversionchange = () => db.close();
  return db;
}

export async function localIdentity(db) {
  const existing = await transaction(db, ["control"], "readonly", (tx) => load(tx.objectStore("control").get("identity")));
  if (existing) return existing;
  const created = await createIdentity();
  return transaction(db, ["control"], "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    const current = await load(control.get("identity"));
    if (current) return current;
    control.add(created, "identity");
    return created;
  });
}

export async function configureSync(db, input, expectedPolicy, genesis) {
  const policy = await readPolicy(input);
  const identity = await localIdentity(db);
  if (expectedPolicy !== policy.digest) throw new PacketError("policy-fingerprint");
  if (!policy.devices.has(identity.device)) throw new PacketError("device-not-enrolled");
  if (genesis !== null && (typeof genesis !== "string" || !/^[a-f0-9]{64}$/.test(genesis))) {
    throw new PacketError("genesis-fingerprint");
  }
  if (genesis === null && policy.value.writer !== identity.device) throw new PacketError("genesis-required");
  return transaction(db, ["control"], "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    if (await load(control.get("state"))) throw new PacketError("already-configured");
    control.add({
      policy: policy.value, digest: policy.digest, genesis, version: 0, head: null,
      generation: 0, positions: {}, receipts: {}, hold: false,
    }, "state");
  });
}

async function readControls(db, incoming = null) {
  return transaction(db, ["control", "events", "sequences"], "readonly", async (tx) => {
    const meta = await load(tx.objectStore("control").get("state"));
    if (!meta) throw new PacketError("not-configured");
    const events = tx.objectStore("events");
    const sequences = tx.objectStore("sequences");
    const active = meta.head && await load(events.get(meta.head));
    const parent = incoming?.event.parent && await load(events.get(incoming.event.parent));
    const seen = incoming && await load(sequences.get([incoming.event.device, incoming.event.sequence]));
    const eventCount = await load(events.count());
    const sequenceCount = await load(sequences.count());
    return { meta, active, parent, seen, eventCount, sequenceCount };
  });
}

function verifyLedger({ meta, eventCount, sequenceCount, active }, repairing = false) {
  const missingActive = repairing && meta.head && !active ? 1 : 0;
  if (eventCount + missingActive !== meta.generation || sequenceCount !== meta.generation) {
    throw new PacketError("ledger-missing");
  }
}

async function verifiedActive(meta, active, policy) {
  if (meta.digest !== policy.digest) throw new PacketError("policy-changed");
  if (!meta.head) {
    if (meta.generation !== 0 || Object.keys(meta.positions).length) throw new PacketError("ledger-missing");
    return null;
  }
  if (!active?.file) throw new PacketError("ledger-missing");
  const packet = await inspectPacket(policy, active.file).catch(() => { throw new PacketError("committed-external-change"); });
  const { event } = packet;
  if (packet.id !== meta.head || event.generation !== meta.generation ||
      !meta.positions || !meta.receipts?.[event.device] || !same(event.positions, meta.positions) ||
      !same(event.positions, meta.receipts[event.device]) || !meta.genesis ||
      (event.generation === 1 && packet.id !== meta.genesis)) throw new PacketError("ledger-mismatch");
  return packet;
}

export async function currentSync(db) {
  const controls = await readControls(db);
  verifyLedger(controls);
  const { meta, active } = controls;
  const policy = await readPolicy(meta.policy);
  const packet = await verifiedActive(meta, active, policy);
  return { meta, packet, file: active?.file ?? null };
}

function delivery(policy, incoming, { meta, parent, seen }, allowGenesis) {
  const { event, id } = incoming;
  if (seen === id) return "duplicate";
  if (seen) return "device-sequence-collision";
  if (meta.hold) return "held";
  if (!meta.head) {
    if (event.parent !== null || event.generation !== 1 || event.sequence !== 1) return "missing-genesis";
    if (!same(event.positions, { [event.device]: 1 })) return "receipt-mismatch";
    if (event.device !== policy.value.writer || (meta.genesis ? meta.genesis !== id : !allowGenesis)) return "genesis-mismatch";
    return "ready";
  }
  if (event.parent !== meta.head) {
    if (parent || event.parent === null) return "fork";
    return event.generation > meta.generation ? "generation-gap" : "unknown-parent";
  }
  if (event.generation !== meta.generation + 1) return "generation-gap";
  if (event.sequence !== (meta.positions[event.device] ?? 0) + 1) return "sequence-gap";
  if (!same(event.positions, { ...meta.positions, [event.device]: event.sequence })) return "receipt-mismatch";
  return "ready";
}

async function evaluate(db, file, allowGenesis) {
  const start = await readControls(db);
  verifyLedger(start);
  const policy = await readPolicy(start.meta.policy);
  let incoming;
  try {
    incoming = await inspectPacket(policy, file);
  } catch (error) {
    await verifiedActive(start.meta, start.active, policy);
    return { meta: start.meta, status: error.code ?? "invalid-packet" };
  }
  const controls = await readControls(db, incoming);
  verifyLedger(controls);
  const parent = await verifiedActive(controls.meta, controls.active, policy);
  let status = delivery(policy, incoming, controls, allowGenesis);
  if (status === "ready") {
    try {
      checkTransition(parent?.snapshot.state, incoming.snapshot.state);
    } catch (error) {
      status = error.code ?? "invalid-transition";
    }
  }
  return { incoming, meta: controls.meta, status };
}

export async function previewPacket(db, file) {
  const result = await evaluate(db, file, false);
  return { head: result.meta.head, status: result.status, id: result.incoming?.id, counts: result.incoming?.snapshot.manifest.counts };
}

async function applyPacket(db, file, { allowGenesis = false, expectedHead } = {}) {
  if (!(file instanceof Blob) || file.size > packetLimit) throw new PacketError("invalid-size");
  const { incoming, meta, status } = await evaluate(db, file, allowGenesis);
  if (expectedHead !== undefined && meta.head !== expectedHead) throw new PacketError("read-head-changed");
  const wire = status === "ready" || status === "duplicate" ? null : await sha(file);
  return transaction(db, names, "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    const live = await load(control.get("state"));
    if (live.version !== meta.version) throw new PacketError("read-head-changed");
    if (status === "duplicate") return { status, id: incoming.id };
    if (status !== "ready") {
      tx.objectStore("quarantine").put({ status, file }, wire);
      if (!meta.hold && ["fork", "device-sequence-collision"].includes(status)) {
        control.put({ ...meta, version: meta.version + 1, hold: true }, "state");
      }
      return { status, id: wire };
    }
    const { event, id } = incoming;
    const positions = { ...meta.positions, [event.device]: event.sequence };
    const receipts = { ...meta.receipts, [event.device]: positions };
    tx.objectStore("events").add({ file }, id);
    tx.objectStore("sequences").add(id, [event.device, event.sequence]);
    control.put({ ...meta, version: meta.version + 1, genesis: meta.genesis ?? id,
      head: id, generation: event.generation, positions, receipts }, "state");
    return { status: "committed", id };
  });
}

export function receivePacket(db, file, expectedHead) {
  return applyPacket(db, file, { expectedHead });
}

export async function startSync(db, file, expectedSha) {
  const { meta } = await currentSync(db);
  if (meta.head || meta.genesis) throw new PacketError("genesis-already-pinned");
  if (!(file instanceof Blob) || file.size > packetLimit || await sha(file) !== expectedSha) throw new PacketError("backup-fingerprint");
  const source = await decode(file);
  if (source.kind !== "complete") throw new PacketError("partial-snapshot");
  const policy = await readPolicy(meta.policy);
  const packet = await createPacket(policy, await localIdentity(db), null, source.state, source.manifest.coverage);
  return applyPacket(db, packet, { expectedHead: null, allowGenesis: true });
}

export async function publishChange(db, expectedHead, mutate) {
  const { meta, packet } = await currentSync(db);
  if (!packet || meta.head !== expectedHead) throw new PacketError("read-head-changed");
  if (meta.hold) throw new PacketError("held");
  const { snapshot } = packet;
  const next = structuredClone(snapshot.state);
  await mutate(next);
  checkTransition(snapshot.state, next);
  const policy = await readPolicy(meta.policy);
  const file = await createPacket(policy, await localIdentity(db), meta, next, snapshot.manifest.coverage);
  try {
    return await applyPacket(db, file);
  } catch (error) {
    if (error.code !== "read-head-changed") throw error;
    return applyPacket(db, file);
  }
}

export function readHeldPacket(db, id) {
  return transaction(db, ["quarantine"], "readonly", (tx) => load(tx.objectStore("quarantine").get(id)));
}

export function readCommittedPacket(db, id) {
  return transaction(db, ["events"], "readonly", (tx) => load(tx.objectStore("events").get(id)));
}

export async function repairActive(db, file, expectedHead) {
  const controls = await readControls(db);
  verifyLedger(controls, true);
  const { meta } = controls;
  if (!meta.head || meta.head !== expectedHead) throw new PacketError("read-head-changed");
  const policy = await readPolicy(meta.policy);
  await verifiedActive(meta, { file }, policy);
  return transaction(db, ["control", "events"], "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    const live = await load(control.get("state"));
    if (live.version !== meta.version) throw new PacketError("read-head-changed");
    tx.objectStore("events").put({ file }, meta.head);
    control.put({ ...meta, version: meta.version + 1 }, "state");
    return { status: "repaired", id: meta.head };
  });
}
