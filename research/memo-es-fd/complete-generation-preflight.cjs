"use strict";
// Detached verification only. The receipt must come from an independent,
// pre-existing committed record, not from this folder or its complete marker.
const { createHash } = require("node:crypto");
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sid = value => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(value);
function stop(code) { return Object.freeze({ verdict:"HOLD", code, writes:0, restoreAuthorized:false }); }
function readJson(bytes) { return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)); }
function preflight(input, trusted, minSequence) {
  try {
    if (!trusted || trusted.phase!=="committed" || !sid(trusted.id) || !digest(trusted.inventoryHash) ||
        !Number.isSafeInteger(minSequence) || minSequence<1 || !Number.isSafeInteger(trusted.sequence)) return stop("NO_TRUSTED_COMMIT");
    if (trusted.sequence<minSequence) return stop("ROLLBACK");
    if (!(input instanceof Map) || input.size<3 || input.size>65535 ||
        [...input].some(([name,b])=>typeof name!=="string" || !Buffer.isBuffer(b))) return stop("INPUT");
    if ([...input.values()].reduce((n,b)=>n+b.length,0)>128*1024*1024) return stop("CAPACITY");
    const catalog=input.get("inventory.json"), marker=input.get("complete.json");
    if (!catalog || !marker || catalog.length>4*1024*1024 || marker.length>4096 || hash(catalog)!==trusted.inventoryHash) return stop("INVENTORY");
    const inv=readJson(catalog), seal=readJson(marker);
    if (inv.version!==1 || inv.purpose!=="portable" || inv.generation!==trusted.id || inv.sequence!==trusted.sequence ||
        !Array.isArray(inv.files) || inv.files.length+2!==input.size ||
        seal.version!==1 || seal.generation!==trusted.id || seal.sequence!==trusted.sequence ||
        seal.inventorySha256!==trusted.inventoryHash || seal.count!==inv.files.length) return stop("MARKER_OR_SCOPE");
    const paths=new Set(), slots=new Set(), gathered=new Map();
    for(const row of inv.files){
      if (!row || !/^part-\d{5}\.bin$/.test(row.file) || typeof row.name!=="string" ||
          !/^(?:[a-z]+\.json|(?:notes|assets)\/[^/:\\\u0000-\u001f]+)$/i.test(row.name) ||
          row.name.split("/").some(x=>x==="."||x===".."||x.endsWith(".")||x.endsWith(" ")) ||
          !digest(row.sha256) || !Number.isSafeInteger(row.size) || row.size<0 ||
          paths.has(row.name.normalize("NFC").toLowerCase()) || slots.has(row.file)) return stop("INVALID_ENTRY");
      paths.add(row.name.normalize("NFC").toLowerCase()); slots.add(row.file);
      const bytes=input.get(row.file);
      if (!bytes || bytes.length!==row.size || hash(bytes)!==row.sha256) return stop("BYTE_MISMATCH");
      gathered.set(row.name,bytes);
    }
    if (!gathered.has("manifest.json") || !gathered.has("collections.json") || !gathered.has("tags.json")) return stop("METADATA_MISSING");
    const manifest=readJson(gathered.get("manifest.json"));
    for(const name of ["collections.json","tags.json"]) if (!Array.isArray(readJson(gathered.get(name)))) return stop("METADATA_INVALID");
    // A v1 portable generation does not claim deletion coverage. Its existing reader
    // rejects deletion-bearing input; do not convert that rejection into a restore.
    if (manifest.coverage?.deletions!=="complete" || !gathered.has("deletions.json"))
      return stop("VERIFIED_PORTABLE_NOT_COMPLETE");
    const deletions=readJson(gathered.get("deletions.json"));
    if (!Array.isArray(deletions) || manifest.deletionsCount!==deletions.length ||
        deletions.some(r=>!r || !sid(r.noteId)) ||
        new Set(deletions.map(r=>r.noteId)).size!==deletions.length) return stop("DELETION_INVALID");
    if (manifest.attachmentIdentity!==1) return stop("ATTACHMENT_METADATA_UNKNOWN");
    return Object.freeze({verdict:"REVIEW_ONLY",code:"BYTES_AND_DECLARED_COVERAGE_MATCH",writes:0,restoreAuthorized:false});
  } catch { return stop("MALFORMED"); }
}
module.exports={preflight,hash};
