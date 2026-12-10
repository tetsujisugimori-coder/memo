"use strict";
const assert=require("node:assert/strict");
const test=require("node:test"), F=require("node:fs/promises"), path=require("node:path"), os=require("node:os");
const {spawnSync}=require("node:child_process");
const {codecFrom,commit,inspect,salvage,sha}=require("./detached-commit.cjs");
const codecReady=codecFrom(process.env.MEMO_SOURCE??path.join(__dirname,"repo"));
const now=()=>new Date("2026-12-09T09:00:00Z");
const coverage=Object.fromEntries(["stores","soleClient","draftsStable","settingsStable","externalSettled","ownerQuiescent","draftAssetsComplete"].map(x=>[x,true]));
async function encode(codec,id,{partial=false,deleteHistory=false,resurrect=false}={}){
 const state=codec.emptyState();
 const base={id:"note-live",title:"架空",body:"synthetic",tags:["tag"],collectionId:"child",revision:1,createdAt:now().toISOString(),updatedAt:now().toISOString()};
 state.notes=[base,{...base,id:"in-trash",deletedAt:now().toISOString()}];
 if(resurrect)state.notes.push({...base,id:"gone"});
 state.collections=[{id:"root",name:"Root",parentId:null},{id:"child",name:"Child",parentId:"root"}];
 state.tags=[{id:"tag",name:"Tag"}];
 state.attachments=[{id:"asset",memoId:base.id,fileName:"日本語.bin",mimeType:"application/octet-stream",blob:new Blob([Buffer.from([5,1,3,0])],{type:"application/octet-stream"}),size:4}];
 state["note-tombstones"]=deleteHistory?[]:[{noteId:"gone",deletionId:"delete1",deletedAt:now().toISOString(),schemaVersion:1}];
 state.theme="dark";
 return Buffer.from(await (await codec.encode(state,partial?{...coverage,soleClient:false}:coverage,id)).arrayBuffer());
}
const snapshot=async dir=>Object.fromEntries(await Promise.all((await F.readdir(dir)).map(async n=>[n,sha(await F.readFile(path.join(dir,n)))])));
async function setup(t) {
 const root=await F.mkdtemp(path.join(os.tmpdir(),"receipt-fixture-"));
 t.after(()=>F.rm(root,{recursive:true,force:true}));
 const archiveDir=path.join(root,"archive"),ledgerDir=path.join(root,"receipt");
 await F.mkdir(archiveDir);await F.mkdir(ledgerDir);
 const codec=await codecReady;
 const opts={archiveDir,ledgerDir,codec};
 const first=await commit({...opts,sequence:1,bytes:await encode(codec,"G1"),initialize:true,now});
 return {root,...opts,first};
}
test("separate read operation: original name, bytes, membership, history and cutoff",async t=>{
 const x=await setup(t), read=await inspect({...x,anchor:x.first.anchorCandidate,minimumSequence:1});
 assert.equal(read.cryptographicAuthenticityEstablished,false);assert.equal(read.deviceSeparationObserved,false);assert.equal(read.automaticPromotion,false);
 assert.equal(x.first.directoryMetadataSynced,process.platform!=="win32");
 const {state}=await x.codec.decode(new Blob([read.bytes]));
 assert.equal(state.attachments[0].fileName,"日本語.bin");
 assert.equal(state.attachments[0].memoId,"note-live");
 assert.deepEqual(Buffer.from(await state.attachments[0].blob.arrayBuffer()),Buffer.from([5,1,3,0]));
 assert.equal(state.collections[0].parentId,"root");assert.equal(state["note-tombstones"][0].noteId,"gone");
 assert.equal(state.notes.find(n=>n.id==="in-trash").deletedAt,now().toISOString());
 assert.equal(state.theme,"dark");
});
test("Node and browser recovery accept 4 MiB receipts inclusively and reject the next byte", async t => {
 const x = await setup(t);
 const { receiptLimit } = await import("../../backup-workspace/archive.js");
 const { inspectRecoveryInputs } = await import("../../backup-workspace/recovery-check.js");
 const pathname = path.join(x.ledgerDir, "commit-0000000000000001.json");
 const original = await F.readFile(pathname);
 const archive = new Blob([(await inspect({...x, anchor:x.first.anchorCandidate, minimumSequence:1})).bytes]);
 for (const offset of [-1, 0, 1]) {
  const bytes = Buffer.alloc(receiptLimit + offset, 32);
  original.copy(bytes);
  await F.writeFile(pathname, bytes);
  const receiptSha256 = sha(bytes);
  const native = inspect({...x, anchor:{sequence:1, receiptSha256}, minimumSequence:1});
  const browser = inspectRecoveryInputs({archive, receiptFile:new Blob([bytes]), minimum:1, expectedHash:receiptSha256});
  if (offset > 0) {
   await Promise.all([assert.rejects(native, {code:"FILE_CONTRACT"}), assert.rejects(browser, /上限 4 MiB/)]);
  } else {
   const [fromDisk, fromBlob] = await Promise.all([native, browser]);
   assert.equal(fromDisk.record.sequence, 1);
   assert.equal(fromBlob.state, "matches");
  }
 }
});
test("a generated oversize receipt fails before publishing archive or receipt", async t => {
 const x = await setup(t);
 const { receiptLimit } = await import("../../backup-workspace/archive.js");
 const archiveDir = path.join(x.root, "overflow-archive");
 const ledgerDir = path.join(x.root, "overflow-ledger");
 await F.mkdir(archiveDir);
 await F.mkdir(ledgerDir);
 const bytes = await encode(x.codec, "large-receipt");
 const decoded = await x.codec.decode(new Blob([bytes]));
 decoded.manifest.inventory = ["x".repeat(receiptLimit)];
 await assert.rejects(commit({archiveDir, ledgerDir, sequence:1, initialize:true, bytes, now,
  codec:{decode:async () => decoded}}), {code:"RECEIPT_TOO_LARGE"});
 assert.deepEqual(await F.readdir(archiveDir), []);
 assert.deepEqual(await F.readdir(ledgerDir), []);
});
test("no anchor and stale anchor are refused; parent chain must resolve",async t=>{
 const x=await setup(t);
 await assert.rejects(inspect({...x,minimumSequence:1}),{code:"NO_INDEPENDENT_ANCHOR"});
 const second=await commit({...x,sequence:2,anchor:x.first.anchorCandidate,bytes:await encode(x.codec,"G2"),now});
 assert.equal(second.record.parentReceiptSha256,x.first.anchorCandidate.receiptSha256);
 await assert.rejects(inspect({...x,anchor:x.first.anchorCandidate,minimumSequence:2}),{code:"ROLLBACK"});
 await F.unlink(path.join(x.ledgerDir,"commit-0000000000000001.json"));
 await assert.rejects(inspect({...x,anchor:second.anchorCandidate,minimumSequence:2}),{code:"ENOENT"});
});
test("same-sized content tamper, rewritten receipt and partial receipt rejected",async t=>{
 const x=await setup(t), opt={...x,anchor:x.first.anchorCandidate,minimumSequence:1};
 const a=path.join(x.archiveDir,"archive-"+x.first.record.archiveSha256+".mnback");
 const original=await F.readFile(a);const modified=Buffer.from(original);modified[modified.length-1]^=1;
 await F.writeFile(a,modified);await assert.rejects(inspect(opt),{code:"ARCHIVE_MISMATCH"});
 await F.writeFile(a,original);
 const r=path.join(x.ledgerDir,"commit-0000000000000001.json");
 await F.writeFile(r,JSON.stringify({...x.first.record,archiveSha256:sha(modified)}));
 await assert.rejects(inspect(opt),{code:"ANCHOR_MISMATCH"});
 const shortened=Buffer.from('{"recordVersion":1}');
 await F.writeFile(r,shortened);
 await assert.rejects(inspect({...opt,anchor:{sequence:1,receiptSha256:sha(shortened)}}),{code:"INCOMPLETE_COMMIT"});
});
test("older or mismatched archive cannot silently erase previously anchored tombstones",async t=>{
 const x=await setup(t);
 for(const shape of [{deleteHistory:true},{deleteHistory:true,resurrect:true}]){
  await assert.rejects(commit({...x,sequence:2,anchor:x.first.anchorCandidate,bytes:await encode(x.codec,"G2",shape),now}),{code:"DELETION_HISTORY_REGRESSED"});
 }
 await assert.rejects(commit({...x,sequence:2,anchor:x.first.anchorCandidate,bytes:await encode(x.codec,"G2",{partial:true}),now}),{code:"INCOMPLETE_ARCHIVE"});
});
for(const stage of ["beforeArchive","archiveHalf","beforeReceipt","receiptHalf"]){
 test(stage+" failed: previous bytes immutable; identical retry allowed",async t=>{
  const x=await setup(t), ar=await snapshot(x.archiveDir), re=await snapshot(x.ledgerDir);
  const next={...x,sequence:2,anchor:x.first.anchorCandidate,bytes:await encode(x.codec,"G2"),now};
  await assert.rejects(commit({...next,onPhase:s=>{if(s===stage)throw new Error("injected");}}),/injected/);
  const after=await snapshot(x.archiveDir);
  for(const [name,digest] of Object.entries(ar))assert.equal(after[name],digest);
  assert.deepEqual(await snapshot(x.ledgerDir),re);
  const good=await commit(next);assert.equal(good.record.sequence,2);
  assert.equal((await commit(next)).anchorCandidate.receiptSha256,good.anchorCandidate.receiptSha256);
 });
}
test("independent competing writers: one immutable sequence receipt, loser cannot override",async t=>{
 const x=await setup(t), next={...x,sequence:2,anchor:x.first.anchorCandidate,now};
 const data=await Promise.all(["G2A","G2B"].map(id=>encode(x.codec,id)));
 const outcomes=await Promise.allSettled(data.map(bytes=>commit({...next,bytes})));
 assert.equal(outcomes.filter(y=>y.status==="fulfilled").length,1);
 assert.equal(outcomes.find(y=>y.status==="rejected").reason.code,"IMMUTABLE_SLOT_CONFLICT");
 const good=outcomes.find(y=>y.status==="fulfilled").value;
 assert.equal((await inspect({...x,anchor:good.anchorCandidate,minimumSequence:2})).record.archiveSha256,good.record.archiveSha256);
});
test("a killed subprocess leaves only a stage artifact; previous committed bytes survive",async t=>{
 const x=await setup(t), old=await snapshot(x.ledgerDir);
 const fixture=path.join(x.root,"fixture");await F.writeFile(fixture,await encode(x.codec,"G2"));
 const code=`const p=JSON.parse(process.argv[1]);const m=require(p.impl);const fs=require('node:fs');(async()=>m.commit({...p,codec:await m.codecFrom(p.source),bytes:fs.readFileSync(p.fixture),onPhase:s=>{if(s==='receiptHalf'){fs.writeSync(1,s);process.kill(process.pid,'SIGKILL')}}}))().catch(e=>{console.error(e);process.exit(4)});`;
 const child=spawnSync(process.execPath,["-e",code,JSON.stringify({impl:path.join(__dirname,"detached-commit.cjs"),source:process.env.MEMO_SOURCE??path.join(__dirname,"repo"),fixture,archiveDir:x.archiveDir,ledgerDir:x.ledgerDir,sequence:2,anchor:x.first.anchorCandidate})],{timeout:5000});
 assert.ifError(child.error);
 assert.equal(String(child.stdout),"receiptHalf");
 if(process.platform==="win32") assert.equal(child.status,1,String(child.stderr));
 else assert.equal(child.signal,"SIGKILL",String(child.stderr));
 const after=await snapshot(x.ledgerDir);assert.equal(after["commit-0000000000000001.json"],old["commit-0000000000000001.json"]);assert.equal(after["commit-0000000000000002.json"],undefined);
 assert.equal(Object.keys(after).filter(x=>x.startsWith(".stage-")).length,1);
 assert.equal((await inspect({...x,anchor:x.first.anchorCandidate,minimumSequence:1})).record.sequence,1);
});
test("without detached receipt, preview only; deleted not selected; Markdown gets unrelated ID",async t=>{
 const x=await setup(t), b=await encode(x.codec,"G2");
 const q=await salvage({codec:x.codec,bytes:b,mode:"bundle"});
 assert.equal(q.deletionAuthority,"UNKNOWN");assert.equal(q.automaticPromotion,false);assert.equal(q.storageWrites,0);
 assert.deepEqual(q.items.map(x=>x.originalId),["note-live"]);assert.match(q.items[0].previewId,/^quarantine-/);
 assert.equal((await salvage({codec:x.codec,bytes:b.subarray(0,250),mode:"bundle"})).verdict,"UNREADABLE_QUARANTINE");
 const md=await salvage({bytes:Buffer.from("# 架空"),mode:"markdown"});
 assert.equal(md.items[0].originalId,null);assert.notEqual(md.items[0].previewId,q.items[0].previewId);
 assert.equal((await salvage({codec:x.codec,bytes:Buffer.from([0xff]),mode:"markdown"})).verdict,"UNREADABLE_QUARANTINE");
});
test("same directory and symlink archive are refused",async t=>{
 const x=await setup(t), a=x.first.anchorCandidate;
 await assert.rejects(inspect({...x,ledgerDir:x.archiveDir,anchor:a,minimumSequence:1}),{code:"LEDGER_NOT_SEPARATE"});
 const file=path.join(x.archiveDir,"archive-"+x.first.record.archiveSha256+".mnback");
 await F.rename(file,file+".hold");
 if(process.platform==="win32") await F.symlink(x.ledgerDir,file,"junction");
 else await F.symlink(file+".hold",file);
 await assert.rejects(inspect({...x,anchor:a,minimumSequence:1}),{code:"ELOOP"});
});
test("fresh process reacquires OS files using independently passed fingerprint",async t=>{
 const x=await setup(t);
 const env={impl:path.join(__dirname,"detached-commit.cjs"),source:process.env.MEMO_SOURCE??path.join(__dirname,"repo"),archiveDir:x.archiveDir,ledgerDir:x.ledgerDir,anchor:x.first.anchorCandidate,minimumSequence:1};
 const command=`const p=JSON.parse(process.argv[1]);const m=require(p.impl);(async()=>{const codec=await m.codecFrom(p.source), info=await m.inspect({...p,codec});const {state}=await codec.decode(new Blob([info.bytes]));console.log(JSON.stringify({name:state.attachments[0].fileName,sha:m.sha(Buffer.from(await state.attachments[0].blob.arrayBuffer())),archive:m.sha(info.bytes),deleted:state['note-tombstones'][0].noteId}));})();`;
 const ran=spawnSync(process.execPath,["-e",command,JSON.stringify(env)],{encoding:"utf8",timeout:5000});
 assert.equal(ran.status,0,ran.stderr);
 assert.deepEqual(JSON.parse(ran.stdout),{name:"日本語.bin",sha:sha(Buffer.from([5,1,3,0])),archive:x.first.record.archiveSha256,deleted:"gone"});
});
test("consistent rewrite of both payload and receipt is blocked by original out-of-band fingerprint",async t=>{
 const x=await setup(t), r=path.join(x.ledgerDir,"commit-0000000000000001.json");
 const original=await F.readFile(r);
 const {state}=await x.codec.decode(new Blob([await encode(x.codec,"G1")]));
 state.notes[0].body='tampered!';
 const alternate=Buffer.from(await (await x.codec.encode(state,coverage,"G1")).arrayBuffer());
 const freshArchive=path.join(x.root,"fakeArchive"),freshLedger=path.join(x.root,"fakeLedger");
 await F.mkdir(freshArchive);await F.mkdir(freshLedger);
 const fake=await commit({archiveDir:freshArchive,ledgerDir:freshLedger,sequence:1,initialize:true,now,codec:x.codec,bytes:alternate});
 assert.notEqual(fake.anchorCandidate.receiptSha256,x.first.anchorCandidate.receiptSha256);
 assert.equal((await inspect({archiveDir:freshArchive,ledgerDir:freshLedger,codec:x.codec,minimumSequence:1,anchor:fake.anchorCandidate})).automaticPromotion,false);
 await assert.rejects(inspect({archiveDir:freshArchive,ledgerDir:freshLedger,codec:x.codec,minimumSequence:1,anchor:x.first.anchorCandidate}),{code:"ANCHOR_MISMATCH"});
 assert.deepEqual(await F.readFile(r),original);
});
