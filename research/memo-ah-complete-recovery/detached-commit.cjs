"use strict";
// Isolated filesystem adapter. No browser, live data, restoration or network APIs.
const { open, link, unlink, realpath, lstat } = require("node:fs/promises");
const { constants: F } = require("node:fs");
const { resolve, join, relative, isAbsolute } = require("node:path");
const { pathToFileURL } = require("node:url");
const { createHash, randomUUID } = require("node:crypto");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const { limit: archiveLimit, receiptLimit } = require("../../backup-workspace/archive.js");
const isHash = s => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const windows = process.platform === "win32";
const noFollow = windows ? 0 : F.O_NOFOLLOW;
const readFlags = F.O_RDONLY | noFollow | (windows ? 0 : F.O_NONBLOCK);
const positive = n => Number.isSafeInteger(n) && n > 0;
const json = o => Buffer.from(JSON.stringify(o));
const reject = id => { let e = Error(id); e.code = id; throw e; };
function exact(o,keys) {
  return o && Object.getPrototypeOf(o) === Object.prototype &&
    Object.keys(o).sort().join() === keys.sort().join();
}
const asciiId = id => typeof id==="string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id);
const receiptPath = n => "commit-"+String(n).padStart(16,"0")+".json";
const archivePath = hash => "archive-"+hash+".mnback";
const outcome = (verdict, extras={}) => Object.freeze({ verdict, automaticPromotion:false, ...extras });
async function codecFrom(fixedCheckout) {
  const base = await realpath(fixedCheckout);
  for(const [name,file] of Object.entries({MemoNexusAttachmentUtils:"attachment-utils.js",MemoNexusBackupBundleUtils:"backup-bundle-utils.js",MemoNexusNoteConflictStore:"note-conflict-store.js"}))
    globalThis[name] = require(join(base,file));
  return import(pathToFileURL(join(base,"backup-workspace/archive.js")).href);
}
async function roots(archive, ledger) {
  if(!windows && noFollow === undefined) reject("FILESYSTEM_NOT_VALIDATED");
  if((await lstat(archive)).isSymbolicLink() || (await lstat(ledger)).isSymbolicLink()) reject("ELOOP");
  const ar=await realpath(archive), re=await realpath(ledger);
  const inside=(a,b)=>{const d=relative(a,b);return d===""||(!isAbsolute(d)&&d.split(/[\\/]/,1)[0]!=="..")};
  const a=await lstat(ar,{bigint:true}), b=await lstat(re,{bigint:true});
  if(inside(ar,re)||inside(re,ar)||!a.isDirectory()||!b.isDirectory()||(a.dev===b.dev&&a.ino===b.ino)) reject("LEDGER_NOT_SEPARATE");
  return { ar,re,deviceSeparationObserved:a.dev!==b.dev };
}
const sameFile = (a,b) => a.dev === b.dev && a.ino === b.ino;
async function bytesAt(path,max) {
  const before=await lstat(path,{bigint:true});
  if(before.isSymbolicLink()) reject("ELOOP");
  if(!before.isFile()) reject("FILE_CONTRACT");
  const fd=await open(path,readFlags);
  try {
    const s=await fd.stat({bigint:true});
    if(!s.isFile()||!sameFile(before,s)||s.size<1n||s.size>BigInt(max)) reject("FILE_CONTRACT");
    // Prevent concurrent growth beyond the captured bound.
    const out=Buffer.alloc(Number(s.size)); let at=0;
    while(at<out.length){const r=await fd.read(out,at,out.length-at,at);if(!r.bytesRead) reject("FILE_SHRANK");at+=r.bytesRead;}
    const after=await lstat(path,{bigint:true});
    // Removing the staging hard link changes inode metadata while another
    // writer can already read the final name. Content checks use mtime and bytes.
    if(!after.isFile()||!sameFile(s,after)||after.size!==s.size||
       after.mtimeNs!==s.mtimeNs) reject("FILE_CHANGED");
    return out;
  } finally{await fd.close();}
}
async function syncDirectory(dir) {
  // Node's Windows file API cannot open a directory handle for fsync.
  if(windows) return;
  const fp=await open(dir,F.O_RDONLY|F.O_DIRECTORY|F.O_NOFOLLOW);
  try{await fp.sync();}finally{await fp.close();}
}
async function createOnly(dir,name,bytes,max,halfway) {
  const temp=join(dir,".stage-"+randomUUID()), dest=join(dir,name);
  let fd, linked=false;
  try{
    fd=await open(temp,F.O_CREAT|F.O_EXCL|F.O_WRONLY|noFollow,0o600);
    const mid=Math.ceil(bytes.length/2);
    await fd.writeFile(bytes.subarray(0,mid));
    await halfway?.();
    await fd.writeFile(bytes.subarray(mid));
    await fd.sync();
    await fd.close(); fd=null;
    if(!(await bytesAt(temp,max)).equals(bytes)) reject("STAGED_HASH");
    try{await link(temp,dest);linked=true;}catch(e){if(e.code!=="EEXIST")throw(e);}
    if(!(await bytesAt(dest,max)).equals(bytes)) reject("IMMUTABLE_SLOT_CONFLICT");
    await syncDirectory(dir);
    return linked?"CREATED":"EXISTING_IDENTICAL";
  }finally{
    await fd?.close();
    await unlink(temp).catch(e=>{if(e.code!=="ENOENT")throw e;});
  }
}
function checkedAnchor(anchor) {
  if(!exact(anchor,["sequence","receiptSha256"]) || !positive(anchor.sequence) || !isHash(anchor.receiptSha256)) reject("NO_INDEPENDENT_ANCHOR");
  return anchor;
}
function decodedInfo(data) {
  const {manifest:m,state}=data;
  if(!asciiId(m.generation)) reject("GENERATION_ID_CONTRACT");
  return { generation:m.generation, version:m.version, schema:m.schema, appVersion:m.appVersion,
    counts:m.counts, inventory:m.inventory, inventorySha256:sha(json(m.inventory)),
    tombstonesSha256:sha(json(state["note-tombstones"])), coverage:data.kind };
}
function parsedReceipt(bytes, archiveLimit){
  let o;try{o=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{reject("MALFORMED_COMMIT");}
  if(!exact(o,["recordVersion","status","sequence","parentReceiptSha256","createdAt","archiveBytes","archiveSha256","bundle"])||
     o.recordVersion!==1||o.status!=="committed"||!positive(o.sequence)||
     !(o.sequence===1?o.parentReceiptSha256===null:isHash(o.parentReceiptSha256))||
     !positive(o.archiveBytes)||o.archiveBytes>archiveLimit||!isHash(o.archiveSha256)||
     !Number.isFinite(Date.parse(o.createdAt))) reject("INCOMPLETE_COMMIT");
  return o;
}
async function inspect({archiveDir, ledgerDir, anchor, minimumSequence, codec}) {
  checkedAnchor(anchor);
  if(!positive(minimumSequence)||anchor.sequence<minimumSequence) reject("ROLLBACK");
  const {ar,re,deviceSeparationObserved}=await roots(archiveDir,ledgerDir);
  const file=await bytesAt(join(re,receiptPath(anchor.sequence)),receiptLimit);
  if(sha(file)!==anchor.receiptSha256) reject("ANCHOR_MISMATCH");
  const record=parsedReceipt(file,archiveLimit);
  if(record.sequence!==anchor.sequence) reject("SEQUENCE_MISMATCH");
  if(record.sequence>1){
    const parent=await bytesAt(join(re,receiptPath(record.sequence-1)),receiptLimit);
    if(sha(parent)!==record.parentReceiptSha256||parsedReceipt(parent,archiveLimit).sequence!==record.sequence-1) reject("PARENT_MISMATCH");
  }
  const bytes=await bytesAt(join(ar,archivePath(record.archiveSha256)),archiveLimit);
  if(bytes.length!==record.archiveBytes||sha(bytes)!==record.archiveSha256) reject("ARCHIVE_MISMATCH");
  const decoded=await codec.decode(new Blob([bytes]));
  if(decoded.kind!=="complete"||!codec.same(record.bundle,decodedInfo(decoded))) reject("COVERAGE_OR_INVENTORY_MISMATCH");
  return outcome("ISOLATED_RESTORE_REVIEW_ONLY",{ record, bytes, deviceSeparationObserved, cryptographicAuthenticityEstablished:false });
}
async function commit({archiveDir,ledgerDir, anchor, sequence, initialize=false, bytes, codec, onPhase, now=()=>new Date()}) {
  // Copy before async operations so the caller cannot change written bytes after verification.
  if(!positive(sequence)||!Buffer.isBuffer(bytes)||bytes.length>archiveLimit) reject("INPUT_CONTRACT");
  bytes=Buffer.from(bytes);
  let prior;
  if(initialize){if(sequence!==1||anchor!=null)reject("GENESIS_CONTRACT");}
  else {
    checkedAnchor(anchor);if(sequence!==anchor.sequence+1)reject("NOT_NEXT_SEQUENCE");
    prior=await inspect({archiveDir,ledgerDir,anchor,minimumSequence:anchor.sequence,codec});
  }
  const {ar,re,deviceSeparationObserved}=await roots(archiveDir,ledgerDir);
  const decoded=await codec.decode(new Blob([bytes]));
  if(decoded.kind!=="complete")reject("INCOMPLETE_ARCHIVE");
  if(prior){
    const earlier=await codec.decode(new Blob([prior.bytes]));
    if(earlier.manifest.generation===decoded.manifest.generation)reject("DUPLICATE_GENERATION_ID");
    const current=new Map(decoded.state["note-tombstones"].map(row=>[row.noteId,row]));
    for(const tombstone of earlier.state["note-tombstones"])
      if(!current.has(tombstone.noteId)||!codec.same(current.get(tombstone.noteId),tombstone))
        reject("DELETION_HISTORY_REGRESSED");
  }
  const record={ recordVersion:1,status:"committed",sequence,parentReceiptSha256:anchor?.receiptSha256??null,createdAt:now().toISOString(),
    archiveBytes:bytes.length,archiveSha256:sha(bytes),bundle:decodedInfo(decoded) };
  const recordBytes=json(record);
  if(recordBytes.length>receiptLimit) reject("RECEIPT_TOO_LARGE");
  await onPhase?.("beforeArchive");
  await createOnly(ar,archivePath(record.archiveSha256),bytes,archiveLimit,()=>onPhase?.("archiveHalf"));
  await onPhase?.("beforeReceipt");
  await createOnly(re,receiptPath(sequence),recordBytes,receiptLimit,()=>onPhase?.("receiptHalf"));
  const made={sequence,receiptSha256:sha(recordBytes)};
  // This is a fingerprint to be retained out of band (not a trust decision from directory listing).
  await inspect({archiveDir,ledgerDir,anchor:made,minimumSequence:sequence,codec});
  return outcome("ROUNDTRIP_COMMIT",{ anchorCandidate:made, record,deviceSeparationObserved,
    directoryMetadataSynced:!windows,cryptographicAuthenticityEstablished:false });
}
async function salvage({bytes,mode,codec}){
  if(!Buffer.isBuffer(bytes)||bytes.length>archiveLimit)return outcome("UNREADABLE_QUARANTINE");
  const provenance={sourceSha256:sha(bytes),deletionAuthority:"UNKNOWN",storageWrites:0};
  try{
    if(mode==="markdown"){
      const body=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
      return outcome("READONLY_SALVAGE_PROPOSAL",{...provenance,items:[{
        previewId:"quarantine-"+randomUUID(), originalId:null, body, status:"UNVERIFIED_READONLY"
      }]});
    }
    if(mode!=="bundle") return outcome("UNREADABLE_QUARANTINE",provenance);
    const {state}=await codec.decode(new Blob([bytes]));
    const tombstones=new Set(state["note-tombstones"].map(x=>x.noteId));
    return outcome("READONLY_SALVAGE_PROPOSAL",{...provenance,items:state.notes
      .filter(x=>x.deletedAt==null&&!tombstones.has(x.id)).map(x=>({
        previewId:"quarantine-"+randomUUID(), originalId:x.id, title:x.title,body:x.body,
        status:"UNVERIFIED_READONLY",
      }))});
  }catch{return outcome("UNREADABLE_QUARANTINE",provenance);}
}
module.exports={codecFrom,commit,inspect,salvage,sha};
