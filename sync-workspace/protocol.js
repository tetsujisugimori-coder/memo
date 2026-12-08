import { coverageOf, decode, encode, limit, same, sha } from "../backup-workspace/archive.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const format = "MNSYNC01";
const headerLimit = 4096;
export const packetLimit = limit + headerLimit + 12;
const hashPattern = /^[a-f0-9]{64}$/;
const publicPattern = /^[a-f0-9]{130}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const signaturePattern = /^[a-f0-9]{128}$/;
const ec = { name: "ECDSA", namedCurve: "P-256" };
const signatureAlgorithm = { name: "ECDSA", hash: "SHA-256" };
const bytes = (value) => encoder.encode(value);
const hex = (value) => Array.from(new Uint8Array(value), (n) => n.toString(16).padStart(2, "0")).join("");
const unhex = (value) => Uint8Array.from(value.match(/../g), (pair) => parseInt(pair, 16));
const json = (value) => bytes(JSON.stringify(value));

export class PacketError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export async function createIdentity() {
  const pair = await crypto.subtle.generateKey(ec, false, ["sign", "verify"]);
  const publicPoint = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { device: await sha(unhex(publicPoint)), publicPoint, key: pair.privateKey };
}

export async function readPolicy(input) {
  const { id, writer, publicPoints } = input ?? {};
  if (typeof id !== "string" || !uuidPattern.test(id) || typeof writer !== "string" ||
      !hashPattern.test(writer) || !Array.isArray(publicPoints) || publicPoints.length < 1 ||
      publicPoints.length > 16 || new Set(publicPoints).size !== publicPoints.length ||
      publicPoints.some((point) => typeof point !== "string" || !publicPattern.test(point))) {
    throw new PacketError("invalid-policy");
  }
  const normalized = { id, writer, publicPoints: [...publicPoints].sort() };
  const devices = new Map();
  for (const point of normalized.publicPoints) {
    const raw = unhex(point);
    const key = await crypto.subtle.importKey("raw", raw, ec, false, ["verify"]);
    devices.set(await sha(raw), key);
  }
  if (!devices.has(writer)) throw new PacketError("unknown-genesis-writer");
  return { value: normalized, digest: await sha(json(normalized)), devices };
}

function eventData({ dataset, parent, generation, device, sequence, positions, payload }) {
  return { format, dataset, parent, generation, device, sequence, positions, payload };
}

function validEvent(event) {
  return [event.dataset, event.device, event.payload].every((v) => typeof v === "string" && hashPattern.test(v)) &&
    (event.parent === null || (typeof event.parent === "string" && hashPattern.test(event.parent))) &&
    Number.isSafeInteger(event.generation) && event.generation >= 1 &&
    Number.isSafeInteger(event.sequence) && event.sequence >= 1 && event.positions &&
    Object.getPrototypeOf(event.positions) === Object.prototype &&
    Object.keys(event.positions).length <= 16 && event.positions[event.device] === event.sequence &&
    Object.entries(event.positions).every(([id, n]) => hashPattern.test(id) && Number.isSafeInteger(n) && n > 0) &&
    Object.keys(event.positions).join() === Object.keys(event.positions).sort().join();
}

function bundleGeneration(event) {
  return [format, event.dataset, event.parent ?? "genesis", event.generation, event.device, event.sequence].join(":");
}

export async function createPacket(policy, identity, cursor, state, coverage) {
  if (!policy.devices.has(identity.device)) throw new PacketError("unknown-device");
  const sequence = (cursor?.positions[identity.device] ?? 0) + 1;
  const next = { ...cursor?.positions, [identity.device]: sequence };
  const event = eventData({
    dataset: policy.digest,
    parent: cursor?.head ?? null,
    generation: (cursor?.generation ?? 0) + 1,
    device: identity.device,
    sequence,
    positions: Object.fromEntries(Object.keys(next).sort().map((id) => [id, next[id]])),
  });
  if (coverageOf(coverage) !== "complete") throw new PacketError("partial-snapshot");
  const bundle = await encode(state, coverage, bundleGeneration(event));
  event.payload = await sha(bundle);
  const signature = hex(await crypto.subtle.sign(signatureAlgorithm, identity.key, json(event)));
  const header = json({ ...event, signature });
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, header.length, true);
  return new Blob([bytes(format), length, header, bundle], { type: "application/octet-stream" });
}

export async function inspectPacket(policy, file) {
  if (!(file instanceof Blob) || file.size > packetLimit || file.size < 13) {
    throw new PacketError("invalid-size");
  }
  const prefix = await file.slice(0, 12).arrayBuffer();
  if (decoder.decode(prefix.slice(0, 8)) !== format) throw new PacketError("foreign-format");
  const length = new DataView(prefix).getUint32(8, true);
  if (length > headerLimit || 12 + length >= file.size) throw new PacketError("incomplete-frame");
  const rawHeader = decoder.decode(await file.slice(12, 12 + length).arrayBuffer());
  const supplied = JSON.parse(rawHeader);
  const event = eventData(supplied);
  const signature = supplied.signature;
  if (!validEvent(event) || typeof signature !== "string" || !signaturePattern.test(signature) ||
      rawHeader !== JSON.stringify({ ...event, signature })) throw new PacketError("invalid-header");
  if (event.dataset !== policy.digest) throw new PacketError("different-dataset");
  if (Object.keys(event.positions).some((id) => !policy.devices.has(id))) throw new PacketError("unknown-device");
  const key = policy.devices.get(event.device);
  if (!key) throw new PacketError("unknown-device");
  if (!await crypto.subtle.verify(signatureAlgorithm, key, unhex(signature), json(event))) {
    throw new PacketError("invalid-signature");
  }
  const bundle = file.slice(12 + length);
  if (await sha(bundle) !== event.payload) throw new PacketError("payload-mismatch");
  const snapshot = await decode(bundle);
  if (snapshot.kind !== "complete") throw new PacketError("partial-snapshot");
  if (snapshot.manifest.generation !== bundleGeneration(event)) throw new PacketError("snapshot-generation");
  return { event, id: await sha(json(event)), snapshot, bundle };
}

export function checkTransition(previous, next) {
  const history = new Map(next["note-tombstones"].map((row) => [row.noteId, row]));
  const deletions = new Set();
  for (const row of history.values()) {
    if (deletions.has(row.deletionId)) throw new PacketError("duplicate-deletion");
    deletions.add(row.deletionId);
  }
  if (!previous) return;
  for (const tombstone of previous["note-tombstones"]) {
    const current = history.get(tombstone.noteId);
    if (!current || !same(tombstone, current)) throw new PacketError("deletion-history-changed");
  }
  const surviving = new Set(next.notes.map((note) => note.id));
  for (const note of previous.notes) {
    if (!surviving.has(note.id) && !history.has(note.id)) throw new PacketError("missing-deletion-event");
  }
}
