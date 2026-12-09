"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const { preflight, hash }=require("./complete-generation-preflight.cjs");
const bytes=v=>Buffer.from(JSON.stringify(v));
const fixture=(complete=false)=>{
 const input=new Map();
 const files={"manifest.json":bytes({attachmentIdentity:1,coverage:{deletions:complete?"complete":"omitted"},...(complete?{deletionsCount:1}:{})}),"collections.json":bytes([]),"tags.json":bytes([]),"notes/a.md":Buffer.from("fixture"),"assets/id.bin":Buffer.from([1,2,3])};
 if(complete)files["deletions.json"]=bytes([{noteId:"deleted-id"}]);
 const rows=Object.entries(files).map(([name,b],i)=>{const file=`part-${String(i+1).padStart(5,"0")}.bin`;input.set(file,b);return {name,file,size:b.length,sha256:hash(b)};});
 const catalog=bytes({version:1,purpose:"portable",sequence:8,generation:"fixture-id",files:rows});
 const inventoryHash=hash(catalog);
 input.set("inventory.json",catalog); input.set("complete.json",bytes({version:1,generation:"fixture-id",sequence:8,count:rows.length,inventorySha256:inventoryHash}));
 return {input,trusted:{phase:"committed",id:"fixture-id",sequence:8,inventoryHash}};
};
for (const [name, mutate, code,complete=false] of [
 ["unchanged prior portable is not full backup",()=>{},"VERIFIED_PORTABLE_NOT_COMPLETE"],
 ["lost receipt",x=>x.trusted=null,"NO_TRUSTED_COMMIT"],
 ["marker written before commit",x=>x.trusted.phase="writing","NO_TRUSTED_COMMIT"],
 ["past generation",x=>x.min=9,"ROLLBACK"],
 ["missing marker",x=>x.input.delete("complete.json"),"INVENTORY"],
 ["missing payload",x=>x.input.delete("part-00004.bin"),"MARKER_OR_SCOPE"],
 ["same-length byte change",x=>x.input.get("part-00005.bin")[1]=9,"BYTE_MISMATCH"],
 ["other generation inventory",x=>x.input.set("inventory.json",bytes({generation:"old"})),"INVENTORY"],
 ["coordinated source and inventory rehash",x=>{const a=JSON.parse(x.input.get("inventory.json"));const b=Buffer.from([1,9,3]);x.input.set("part-00005.bin",b);a.files[4].sha256=hash(b);const changed=bytes(a);x.input.set("inventory.json",changed);const m=JSON.parse(x.input.get("complete.json"));m.inventorySha256=hash(changed);x.input.set("complete.json",bytes(m));},"INVENTORY"],
 ["complete-scope fixture still never authorizes import",()=>{},"BYTES_AND_DECLARED_COVERAGE_MATCH",true],
]) test(name,()=>{const f=fixture(complete);mutate(f);const x=preflight(f.input,f.trusted,f.min??8);assert.equal(x.code,code);assert.equal(x.writes,0);assert.equal(x.restoreAuthorized,false);});
