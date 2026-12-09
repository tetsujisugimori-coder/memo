import {createRequire} from "node:module";
import {createServer} from "node:http";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const pkg = createRequire(import.meta.url);
const engine = process.env.DL_ENGINE ?? "chromium";
const playwright=pkg(process.env.DL_PLAYWRIGHT || "playwright");
const launch = {headless:true};
if(process.env.DL_BROWSER_PATH) launch.executablePath=process.env.DL_BROWSER_PATH;
const directory=await mkdtemp(path.join(tmpdir(),"memo-dl-dv-profile-"));
const bytes=await readFile(new URL("./attachment-store.mjs",import.meta.url));
const server=createServer((req,res)=>{
  if(req.url==="/attachment-store.mjs") {res.setHeader("Content-Type","text/javascript");res.end(bytes);}
  else if(req.url==="/") {res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>Synthetic IDB</title>");}
  else {res.statusCode=404;res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const url="http://127.0.0.1:"+server.address().port;
const results=[];
async function verify(context,step) {
  const page=await context.newPage();
  await page.goto(url,{timeout:10000});
  const value=await page.evaluate(async (stage)=>{
    const work=async()=>{
      const {writeAtomic,readFromNewConnection}=await import("/attachment-store.mjs");
      const db="memo-dl-dv-browser";
      const info={id:"a1",memoId:"m1",fileName:"資料 ①.txt",mimeType:"Text/Plain",size:3};
      if(stage==="initial") {
        await writeAtomic(db,{id:"m1",body:"committed"},info,new Uint8Array([222,97,98,99,173]).subarray(1,4));
        let duplicate;
        try {await writeAtomic(db,{id:"m1",body:"must roll back"},info,new Blob(["XYZ"]));}
        catch (e) {duplicate=e.name;}
        if(duplicate!=="ConstraintError") throw new Error("duplicate did not abort: "+duplicate);
      }
      const row=await readFromNewConnection(db,"m1","a1");
      return {body:row.memo.body,file:row.attachment.fileName,mime:row.attachment.mimeType,
        bytes:[...new Uint8Array(await row.attachment.blob.arrayBuffer())]};
    };
    return await Promise.race([work(),new Promise((_,rej)=>setTimeout(()=>rej(new Error("8s deadline")),8000))]);
  },step);
  assert.deepEqual(value,{body:"committed",file:"資料 ①.txt",mime:"Text/Plain",bytes:[97,98,99]});
  results.push({step,...value});
  await page.close();
}
let context;
try {
  context=await playwright[engine].launchPersistentContext(directory,launch);
  await verify(context,"initial");await context.close();context=null;
  context=await playwright[engine].launchPersistentContext(directory,launch);
  await verify(context,"restart");
  process.stdout.write(JSON.stringify({engine, results})+"\n");
} finally {
  if(context) await context.close();
  await new Promise(resolve=>server.close(resolve));
  await rm(directory,{recursive:true,force:true});
}
