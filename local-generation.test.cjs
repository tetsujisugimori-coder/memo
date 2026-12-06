const {test} = require("node:test");
const assert = require("node:assert/strict");
const {buildPlan,layout,verify,separate} = require("./local-generation.js");

function directory(entries = []) {
  const children = new Map(entries);
  return { kind:"directory", keys:() => children.keys(), entries:() => children.entries(),
    isSameEntry:async function(other){ return this === other; }, resolve:async other => {
      const match = [...children].find(([,handle])=>handle===other);
      return match ? [match[0]] : null;
    }, children };
}
function file(blob){return {kind:"file",getFile:async()=>blob};}

async function fixture() {
  const plan = await buildPlan([{name:"notes/a.md",content:"synthetic fixture"}],4096);
  const data = plan[0];
  const entry = {id:"id",sequence:1,directory:"generation",files:plan.map(({blob,...item})=>item)};
  const {catalog} = layout(entry);
  entry.inventoryHash = Buffer.from(await crypto.subtle.digest("SHA-256",await catalog.arrayBuffer())).toString("hex");
  const content = directory([[data.file,file(data.blob)],["inventory.json",file(catalog)],["complete.json",file(layout(entry).seal)]]);
  const root = directory([[entry.directory,content]]);
  entry.handle = root;
  return {entry,content,root};
}
test("empty and disjoint target required; unknown relation blocks", async()=>{
  const root=directory(), child=directory(), other=directory([["child",child]]);
  await separate(root,[other]);
  await assert.rejects(separate(root,[root]));
  await assert.rejects(separate(child,[other]));
  await assert.rejects(separate(other,[child]));
  await assert.rejects(separate(root,[{kind:"directory"}]));
});
test("logical ZIP path, filename duplicates and capacity checked before output", async()=>{
  for(const name of ["../x","a\\b","C:temp","/a"]) await assert.rejects(buildPlan([{name,content:"x"}],4000));
  await assert.rejects(buildPlan([{name:"a",content:"x"},{name:"A",content:"x"}],4000));
  await assert.rejects(buildPlan([{name:"a",content:"x"}],80));
});
test("complete marker without independent intent completion does not qualify", async()=>{
  const {root,entry,content}=await fixture();
  assert.deepEqual(await verify(root,{...entry,phase:"writing"},true),{status:"unconfirmed"});
  assert.equal((await verify(root,{...entry,phase:"committed"},true)).files[0].name,"notes/a.md");
  content.children.delete("complete.json");
  assert.equal((await verify(root,{...entry,phase:"writing"})).status,"partial");
  assert.equal((await verify(root,{...entry,phase:"committed"})).status,"external-change");
});
test("empty observations distinguish unsent intent, unknown write and loss of committed generation", async()=>{
  const {root,entry}=await fixture();
  root.children.clear();
  for(const [phase,status] of [["intended","unwritten"],["writing","unknown"],["committed","external-change"]]) {
    assert.equal((await verify(root,{...entry,phase})).status,status);
  }
  assert.equal((await verify(directory(),entry)).status,"unknown");
});
test("modifications, extra files and missing payload never expose recovery data",async()=>{
  const {root,entry,content}=await fixture();
  for(const mutate of [
    () => content.children.set("extra",file(new Blob(["extra"]))),
    () => {content.children.delete("extra");content.children.set(entry.files[0].file,file(new Blob(["modified fixture!"])));},
    () => content.children.delete(entry.files[0].file)
  ]){
    mutate();
    assert.deepEqual(await verify(root,{...entry,phase:"committed"},true),{status:"external-change"});
  }
});
