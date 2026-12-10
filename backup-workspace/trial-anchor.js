import { sha } from "./archive.js";

export const anchorFormat = "memo-nexus-trial-external-anchor-v1";
const digest = /^[a-f0-9]{64}$/;
const identity = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const generation = (value) => Number.isSafeInteger(value) && value >= 0;

export function validateAnchor(value) {
  return value?.format === anchorFormat && typeof value.environment === "string" && identity.test(value.environment)
    && typeof value.dataset === "string" && identity.test(value.dataset) && generation(value.generation)
    && (value.parent === null || (generation(value.parent?.generation) && value.parent.generation < value.generation
      && typeof value.parent.sha256 === "string" && digest.test(value.parent.sha256)))
    && typeof value.referenceSha256 === "string" && digest.test(value.referenceSha256)
    && typeof value.contentSha256 === "string" && digest.test(value.contentSha256)
    && typeof value.extractSha256 === "string" && digest.test(value.extractSha256)
    && value.save === "download-prepared" && value.verification === "supported-db-contents"
    && typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt));
}

export async function prepareAnchor(snapshot, extract, environment, dataset, parent = null) {
  const ref = snapshot.sourceReference;
  if (!ref || snapshot.completeness !== "supported-db-contents")
    throw new Error("切替確定記録と全対応項目を照合できたDBを読み直してください。");
  const anchor = { format: anchorFormat, environment, dataset, generation: ref.generation, parent,
    referenceSha256: ref.sha256, contentSha256: snapshot.contentSha256, extractSha256: await sha(extract), save: "download-prepared",
    verification: snapshot.completeness, createdAt: new Date().toISOString() };
  if (!validateAnchor(anchor)) throw new Error("保存環境ID、データ集合ID、親記録を確認してください。");
  return anchor;
}

// A receipt cannot determine whether an independent copy is the newest copy.
// Older/newer numbers are observations. They do not establish common ancestry.
export function assessAnchor(anchor, inventory, extractSha256, contentSha256 = null) {
  if (anchor == null) return "external-record-missing";
  if (!validateAnchor(anchor)) return "external-record-invalid";
  if (extractSha256 !== null && extractSha256 !== anchor.extractSha256) return "extract-digest-mismatch";
  const current = inventory.finalized;
  if (!current) return inventory.banks.length ? "internal-record-unconfirmed" : "profile-evidence-missing";
  if (current.generation < anchor.generation) return "internal-older-or-diverged";
  if (current.generation > anchor.generation) return "external-older-or-diverged";
  if (current.sha256 !== anchor.referenceSha256) return "same-generation-different-reference";
  if (contentSha256 !== null && anchor.contentSha256 !== contentSha256) return "reference-match-content-differs";
  if (contentSha256 === null) return "reference-match-content-unverified";
  return extractSha256 === null ? "reference-match-extract-unverified" : "reference-and-extract-match";
}
