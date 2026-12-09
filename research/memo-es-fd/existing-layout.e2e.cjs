"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs/promises"), os=require("node:os"), p=require("node:path");
const {preflight,hash}=require("./complete-generation-preflight.cjs");
const {buildPlan,layout}=require(p.resolve(process.env.MEMO_SOURCE||".","local-generation.js"));
test("actual product generation layout roundtrips through two isolated directories on one host without granting full import",async t=>{
 const base=await fs.mkdtemp(p.join(os.tmpdir(),"memo-generation-synthetic-"));
 t.after(()=>fs.rm(base,{recursive:true}));
 const source=p.join(base,"source"); await fs.mkdir(source);
 const inRows=[
  ["manifest.json",'{"coverage":{"inventory":"sha256","deletions":"omitted"}}'],
  ["collections.json","[]"],["tags.json","[]"],["notes/記録.md","隔離資料"],
  ["assets/添付.bin",new Blob([new Uint8Array([1,2,3])])],["assets/空.bin",new ArrayBuffer(0)]
 ];
 const plan=await buildPlan(inRows.map(([name,content])=>({name,content})),1024*1024);
 const entry={phase:"committed",id:"fixture-native",sequence:3,files:plan.map(({blob,...rest})=>rest)};
 for(const row of plan) await fs.writeFile(p.join(source,row.file),Buffer.from(await row.blob.arrayBuffer()),{flag:"wx"});
 entry.inventoryHash=hash(Buffer.from(await layout(entry).catalog.arrayBuffer()));
 const {catalog,seal}=layout(entry);
 for(const [name,blob] of [["inventory.json",catalog],["complete.json",seal]]) await fs.writeFile(p.join(source,name),Buffer.from(await blob.arrayBuffer()),{flag:"wx"});
 const read=async dir=>new Map(await Promise.all((await fs.readdir(dir)).map(async n=>[n,await fs.readFile(p.join(dir,n))])));
 const before=await read(source);
 assert.equal(preflight(before,entry,3).code,"VERIFIED_PORTABLE_NOT_COMPLETE");
 assert.equal(preflight(before,null,3).code,"NO_TRUSTED_COMMIT");
 const changed=p.join(base,"same-length-control"); await fs.cp(source,changed,{recursive:true});
 await fs.writeFile(p.join(changed,plan[4].file),Buffer.from([1,7,3]));
 assert.equal(preflight(await read(changed),entry,3).code,"BYTE_MISMATCH");
 assert.deepEqual(await read(source),before);
});
