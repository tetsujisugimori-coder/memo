import { decode, safeData, same, sha } from "../backup-workspace/archive.js";
import { checkTransition, createIdentity, createPacket, inspectPacket, PacketError, packetLimit, readPolicy } from "./protocol.js";

const database = "memo-nexus-isolated-sync-v1";
const names = ["control", "events", "sequences", "quarantine"];
const binaryType = { type: "application/octet-stream" };
const load = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function storedFile(record) {
  if (record?.bytes instanceof ArrayBuffer) return new Blob([record.bytes], binaryType);
  // Early isolated candidates stored Blobs. Read them using the same signature checks.
  return record?.file instanceof Blob ? record.file : null;
}

async function readBytes(file) {
  if (!(file instanceof Blob) || file.size > packetLimit) throw new PacketError("invalid-size");
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) throw new PacketError("input-length-mismatch");
  return bytes;
}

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
    const activeIndex = meta.head && meta.headDevice && await load(sequences.get([meta.headDevice, meta.headSequence]));
    const parent = incoming?.event.parent && await load(events.get(incoming.event.parent));
    const seen = incoming && await load(sequences.get([incoming.event.device, incoming.event.sequence]));
    const seenPacket = seen && await load(events.get(seen));
    const eventCount = await load(events.count());
    const sequenceCount = await load(sequences.count());
    return { meta, active, activeIndex, parent, seen, seenPacket, eventCount, sequenceCount };
  });
}

function verifyLedger({ meta, eventCount, sequenceCount, active }, repairing = false) {
  const missingActive = repairing && meta.head && !active ? 1 : 0;
  if (eventCount + missingActive !== meta.generation || sequenceCount !== meta.generation) {
    throw new PacketError("ledger-missing");
  }
}

async function verifiedActive({ meta, active, activeIndex }, policy) {
  if (meta.digest !== policy.digest) throw new PacketError("policy-changed");
  if (!meta.head) {
    if (meta.generation !== 0 || Object.keys(meta.positions).length) throw new PacketError("ledger-missing");
    return null;
  }
  const file = storedFile(active);
  if (!file) throw new PacketError("ledger-missing");
  const packet = await inspectPacket(policy, file).catch(() => { throw new PacketError("committed-external-change"); });
  const { event } = packet;
  if (packet.id !== meta.head || event.generation !== meta.generation ||
      activeIndex !== meta.head || event.device !== meta.headDevice || event.sequence !== meta.headSequence ||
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
  const packet = await verifiedActive(controls, policy);
  return { meta, packet, file: storedFile(active) };
}

function follows(event, generation, positions) {
  if (event.generation !== generation + 1) return "generation-gap";
  if (event.sequence !== (positions[event.device] ?? 0) + 1) return "sequence-gap";
  if (!same(event.positions, { ...positions, [event.device]: event.sequence })) return "receipt-mismatch";
  return "ready";
}

function delivery(policy, incoming, { meta, seen }, otherParent, allowGenesis) {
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
    if (otherParent) {
      const status = follows(event, otherParent.generation, otherParent.positions);
      return status === "ready" ? "fork" : status;
    }
    if (event.parent === null) {
      if (event.device !== policy.value.writer) return "genesis-mismatch";
      const status = follows(event, 0, {});
      return status === "ready" ? "fork" : status;
    }
    return event.generation > meta.generation ? "generation-gap" : "unknown-parent";
  }
  return follows(event, meta.generation, meta.positions);
}

async function verifyIndexed(policy, record, id) {
  const file = storedFile(record);
  if (!file) throw new PacketError("ledger-mismatch");
  const packet = await inspectPacket(policy, file).catch(() => { throw new PacketError("ledger-mismatch"); });
  if (packet.id !== id) throw new PacketError("ledger-mismatch");
  return packet.event;
}

async function evaluate(db, file, allowGenesis) {
  const start = await readControls(db);
  verifyLedger(start);
  const policy = await readPolicy(start.meta.policy);
  let incoming;
  try {
    incoming = await inspectPacket(policy, file);
  } catch (error) {
    await verifiedActive(start, policy);
    return { meta: start.meta, status: error.code ?? "invalid-packet" };
  }
  const controls = await readControls(db, incoming);
  verifyLedger(controls);
  const active = await verifiedActive(controls, policy);
  const { event } = incoming;
  const previouslyReceived = (controls.meta.positions[event.device] ?? 0) >= event.sequence;
  if (previouslyReceived !== Boolean(controls.seen)) throw new PacketError("ledger-mismatch");
  if (controls.seen) {
    const indexed = await verifyIndexed(policy, controls.seenPacket, controls.seen);
    if (indexed.device !== event.device || indexed.sequence !== event.sequence) throw new PacketError("ledger-mismatch");
  }
  const otherParent = controls.parent && event.parent !== controls.meta.head
    ? await verifyIndexed(policy, controls.parent, event.parent) : null;
  let status = delivery(policy, incoming, controls, otherParent, allowGenesis);
  if (status === "ready") {
    try {
      checkTransition(active?.snapshot.state, incoming.snapshot.state);
    } catch (error) {
      status = error.code ?? "invalid-transition";
    }
  }
  return { incoming, meta: controls.meta, status };
}

export async function previewPacket(db, file) {
  const bytes = await readBytes(file);
  const result = await evaluate(db, new Blob([bytes], binaryType), false);
  return {
    head: result.meta.head, status: result.status, id: result.incoming?.id,
    parent: result.incoming?.event.parent, generation: result.incoming?.event.generation,
    counts: result.incoming?.snapshot.manifest.counts, wire: await sha(bytes),
  };
}

async function applyPacket(db, file, { allowGenesis = false, expectedHead, expectedWire } = {}) {
  const bytes = await readBytes(file);
  const previewHash = expectedWire === undefined ? null : await sha(bytes);
  if (previewHash !== null && previewHash !== expectedWire) throw new PacketError("preview-input-changed");
  const { incoming, meta, status } = await evaluate(db, new Blob([bytes], binaryType), allowGenesis);
  if (expectedHead !== undefined && meta.head !== expectedHead) throw new PacketError("read-head-changed");
  const wire = status === "ready" || status === "duplicate" ? null : previewHash ?? await sha(bytes);
  return transaction(db, names, "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    const live = await load(control.get("state"));
    if (live.version !== meta.version) throw new PacketError("read-head-changed");
    if (status === "duplicate") return { status, id: incoming.id };
    if (status !== "ready") {
      tx.objectStore("quarantine").put({ status, bytes }, wire);
      if (!meta.hold && ["fork", "device-sequence-collision"].includes(status)) {
        control.put({ ...meta, version: meta.version + 1, hold: true }, "state");
      }
      return { status, id: wire };
    }
    const { event, id } = incoming;
    const positions = { ...meta.positions, [event.device]: event.sequence };
    const receipts = { ...meta.receipts, [event.device]: positions };
    tx.objectStore("events").add({ bytes }, id);
    tx.objectStore("sequences").add(id, [event.device, event.sequence]);
    control.put({ ...meta, version: meta.version + 1, genesis: meta.genesis ?? id,
      head: id, headDevice: event.device, headSequence: event.sequence,
      generation: event.generation, positions, receipts }, "state");
    return { status: "committed", id };
  });
}

export function receivePacket(db, file, expectedHead, expectedWire) {
  return applyPacket(db, file, { expectedHead, expectedWire });
}

export async function startSync(db, file, expectedSha) {
  const { meta } = await currentSync(db);
  if (meta.head || meta.genesis) throw new PacketError("genesis-already-pinned");
  const bytes = await readBytes(file);
  if (await sha(bytes) !== expectedSha) throw new PacketError("backup-fingerprint");
  const source = await decode(new Blob([bytes], binaryType));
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
  const { attachments, ...data } = snapshot.state;
  const next = { ...safeData(data), attachments: attachments.map(({ blob, ...fields }) => ({ ...safeData(fields), blob })) };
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

export async function readHeldPacket(db, id) {
  const record = await transaction(db, ["quarantine"], "readonly", (tx) => load(tx.objectStore("quarantine").get(id)));
  const file = storedFile(record);
  if (!file) return null;
  if (await sha(file) !== id) throw new PacketError("quarantine-external-change");
  return { file, status: record.status };
}

export async function readCommittedPacket(db, id) {
  const { meta } = await readControls(db);
  const policy = await readPolicy(meta.policy);
  if (policy.digest !== meta.digest) throw new PacketError("policy-changed");
  const record = await transaction(db, ["events"], "readonly", (tx) => load(tx.objectStore("events").get(id)));
  if (!record) throw new PacketError("committed-packet-missing");
  const event = await verifyIndexed(policy, record, id);
  const indexed = await transaction(db, ["sequences"], "readonly", (tx) =>
    load(tx.objectStore("sequences").get([event.device, event.sequence])));
  if (indexed !== id || (meta.positions[event.device] ?? 0) < event.sequence) throw new PacketError("ledger-mismatch");
  return { file: storedFile(record), parent: event.parent, generation: event.generation };
}

export async function repairActive(db, file, expectedHead) {
  const controls = await readControls(db);
  verifyLedger(controls, true);
  const { meta } = controls;
  if (!meta.head || meta.head !== expectedHead) throw new PacketError("read-head-changed");
  const policy = await readPolicy(meta.policy);
  const bytes = await readBytes(file);
  await verifiedActive({ ...controls, active: { bytes } }, policy);
  return transaction(db, ["control", "events"], "readwrite", async (tx) => {
    const control = tx.objectStore("control");
    const live = await load(control.get("state"));
    if (live.version !== meta.version) throw new PacketError("read-head-changed");
    tx.objectStore("events").put({ bytes }, meta.head);
    control.put({ ...meta, version: meta.version + 1 }, "state");
    return { status: "repaired", id: meta.head };
  });
}
