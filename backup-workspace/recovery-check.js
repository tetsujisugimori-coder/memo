import { decode, same, sha } from "./archive.js";

const REQUIRED = ["recordVersion","status","sequence","parentReceiptSha256","createdAt",
  "archiveBytes","archiveSha256","bundle"];
const recordLimit = 4 * 1024 * 1024;
const archiveLimit = 64 * 1024 * 1024;
const hash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const generation = (n) => Number.isSafeInteger(n) && n > 0;
const rawJSON = (value) => new TextEncoder().encode(JSON.stringify(value));
const bytes = async (file) => {
  if (!(file instanceof Blob) || file.size < 1 || file.size > recordLimit)
    throw new Error("確定記録の大きさが不正です（上限 4 MiB）。");
  return file.arrayBuffer();
};
const parse = (data) => {
  const receipt = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  if (!receipt || Object.getPrototypeOf(receipt) !== Object.prototype ||
      !same(Object.keys(receipt).sort(), [...REQUIRED].sort()) ||
      receipt.recordVersion !== 1 || receipt.status !== "committed" ||
      !generation(receipt.sequence) ||
      !(receipt.sequence === 1 ? receipt.parentReceiptSha256 === null : hash(receipt.parentReceiptSha256)) ||
      !Number.isFinite(Date.parse(receipt.createdAt)) ||
      !generation(receipt.archiveBytes) || receipt.archiveBytes > archiveLimit ||
      !hash(receipt.archiveSha256) || !receipt.bundle)
    throw new Error("確定記録の形式が不完全です。");
  return receipt;
};

export async function inspectRecoveryInputs({archive, receiptFile, parentFile, expectedHash, minimum}) {
  if (!archive) throw new Error("バックアップを選択してください。");
  if (!receiptFile) return { state: "salvage-only" };
  if (!hash(expectedHash) || !generation(minimum))
    throw new Error("別に保持した確定記録のSHA-256と、既知の最新世代を入力してください。");
  const receiptBytes = await bytes(receiptFile);
  if (await sha(receiptBytes) !== expectedHash)
    throw new Error("別に保持したSHA-256と確定記録が一致しません。");
  const record = parse(receiptBytes);
  if (record.sequence !== minimum)
    throw new Error("確定記録が、別に控えた最新世代と一致しません。");
  if (record.sequence > 1) {
    const parentBytes = await bytes(parentFile);
    if (await sha(parentBytes) !== record.parentReceiptSha256)
      throw new Error("ひとつ前の世代を照合できません。");
    const parent = parse(parentBytes);
    if (parent.sequence !== record.sequence - 1)
      throw new Error("ひとつ前の世代を照合できません。");
    if (parent.bundle.generation === record.bundle.generation)
      throw new Error("連番が異なっても同じバックアップ世代は受け入れません。");
  }
  if (archive.size !== record.archiveBytes || await sha(archive) !== record.archiveSha256)
    throw new Error("確定記録とバックアップのSHA-256または大きさが一致しません。");
  const decoded = await decode(archive);
  const m = decoded.manifest;
  const expectedBundle = {
    generation: m.generation, version: m.version, schema: m.schema, appVersion: m.appVersion,
    counts: m.counts, inventory: m.inventory, inventorySha256: await sha(rawJSON(m.inventory)),
    tombstonesSha256: await sha(rawJSON(decoded.state["note-tombstones"])), coverage: decoded.kind
  };
  if (decoded.kind !== "complete" || !same(record.bundle, expectedBundle))
    throw new Error("持ち出し範囲、目録、または完全削除履歴が一致しません。");
  return { state: "matches", sequence: record.sequence, generation: m.generation,
    archiveSha256: record.archiveSha256, receiptSha256: expectedHash,
    notes: m.counts.notes, attachments: m.counts.attachments, tombstones: m.counts["note-tombstones"],
    decoded };
}

export function bindRecoveryCheck(scope, onChange, onResult) {
  const $ = (id) => scope.querySelector("#" + id);
  const out = $("recovery-check-result"), button = $("recovery-check-run");
  const inputs = () => ({
    archive: $("recovery-check-bundle").files[0],
    receiptFile: $("recovery-check-receipt").files[0],
    parentFile: $("recovery-check-parent").files[0],
    expectedHash: $("recovery-check-hash").value.trim().toLowerCase(),
    minimum: Number($("recovery-check-minimum").value)
  });
  let revision = 0, busy = false;
  for (const field of scope.querySelectorAll("input")) {
    field.addEventListener("input", () => {
      revision += 1;
      onChange();
      out.dataset.state = "idle";
      out.textContent = "入力が変わりました。まだ照合していません。";
    });
  }
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    const checking = ++revision;
    out.dataset.state = "checking";
    out.textContent = "別に保持した記録と、バックアップの中身を照合中…";
    try {
      const r = await inspectRecoveryInputs(inputs());
      if (checking !== revision) return;
      out.dataset.state = r.state;
      out.textContent = r.state === "matches"
        ? `照合一致。第${r.sequence}世代：メモ${r.notes}件、添付${r.attachments}件、完全削除履歴${r.tombstones}件。まだ復旧していません。同一媒体障害・記録の出所は別確認です。`
        : "確定記録がありません。完全復旧に使えるか不明です。必要なら『原稿を選んで隔離救済』で個別に確認してください。";
    } catch (error) {
      if (checking === revision) {
        out.dataset.state = "blocked";
        out.textContent = "照合を停止しました。データは変更していません。 " + error.message;
      }
    } finally {
      busy = false;
      button.disabled = false;
      onResult();
    }
  });
  return { inputs, matches: () => out.dataset.state === "matches" };
}
