import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {encodeAttachment,decodeAttachment,writeAtomic} from "./attachment-store.mjs";
const info={id:"a-1",memoId:"m-1",fileName:"資料 ①.txt",mimeType:"Text/Plain",size:3};
const expected="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
async function digest(blob){return createHash("sha256").update(Buffer.from(await blob.arrayBuffer())).digest("hex")}
test("view offsets, detached input alias and independent expected digest",async()=>{
  const src=new Uint8Array([222,97,98,99,173]);
  const copy=await encodeAttachment(info,src.subarray(1,4));src[2]=0;
  const out=decodeAttachment(copy,"m-1","a-1");
  assert.equal(await digest(out.blob),expected);
  assert.equal(out.fileName,info.fileName);assert.equal(out.mimeType,"Text/Plain");assert.equal(out.blob.type,"text/plain");
});
test("old Blob is readable and returned without rewriting the record",async()=>{
  const original=new Blob(["abc"],{type:"text/plain"});
  const record={...info,blob:original};
  const out=decodeAttachment(record,"m-1","a-1");
  assert.equal(out.blob,original);assert.equal(await digest(out.blob),expected);
  assert.equal(Object.hasOwn(record,"storageFormat"),false);
});
test("unknown, mixed payload, missing type and mismatched length fail closed",async()=>{
  const row=await encodeAttachment(info,new Blob(["abc"]));
  for(const bad of [{...row,storageFormat:"v99"},{...row,blob:new Blob(["abc"])},
    {...row,storageFormat:undefined},{...row,size:4}]) assert.throws(()=>decodeAttachment(bad,"m-1","a-1"),TypeError);
  await assert.rejects(encodeAttachment(info,new Uint8Array(1)),TypeError);
});
test("same bytes do not confer ownership or identity",async()=>{
  const row=await encodeAttachment(info,new Uint8Array([97,98,99]).buffer);
  assert.throws(()=>decodeAttachment(row,"other","a-1"),TypeError);
  assert.throws(()=>decodeAttachment(row,"m-1","other"),TypeError);
  await assert.rejects(writeAtomic("memo-dl-dv-test",{id:"wrong",body:"test"},info,new Blob(["abc"])),TypeError);
});
