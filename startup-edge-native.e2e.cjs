"use strict";
// Actual Edge binary on an ephemeral Windows runner. OPFS is not an OS-picked
// folder: this test does not claim native showDirectoryPicker permission parity.
const assert=require("node:assert/strict");
const http=require("node:http");
const {chromium}=require("playwright");
(async()=>{
  const server=http.createServer((_req,res)=>res.writeHead(200,{"Content-Type":"text/html"}).end("<title>isolated Edge test</title>"));
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({channel:"msedge",headless:true});
    const context=await browser.newContext();
    const page=await context.newPage();
    await page.goto("http://127.0.0.1:"+server.address().port);
    const result=await page.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      const file=await root.getFileHandle("synthetic.txt",{create:true});
      const writer=await file.createWritable();
      await writer.write("SYNTHETIC");await writer.close();
      const open=indexedDB.open("startup-edge-fixture",1);
      const db=await new Promise((resolve,reject)=>{open.onupgradeneeded=()=>open.result.createObjectStore("handles");open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
      await new Promise((resolve,reject)=>{const tx=db.transaction("handles","readwrite");tx.objectStore("handles").put(root,"root");tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
      const restored=await new Promise((resolve,reject)=>{const tx=db.transaction("handles","readonly");const q=tx.objectStore("handles").get("root");tx.oncomplete=()=>resolve(q.result);tx.onabort=()=>reject(tx.error);});
      const text=await (await (await restored.getFileHandle("synthetic.txt")).getFile()).text();
      let permission="NOT_SUPPORTED";
      if(typeof restored.queryPermission==="function"){
        permission=await Promise.race([restored.queryPermission({mode:"readwrite"}).catch(e=>"ERROR:"+e.name),new Promise(r=>setTimeout(()=>r("TIMEOUT"),4000))]);
      }
      db.close();
      return {picker:typeof showDirectoryPicker,kind:restored.kind,same:await root.isSameEntry(restored),text,permission,userAgent:navigator.userAgent};
    });
    assert.equal(result.kind,"directory");assert.equal(result.same,true);assert.equal(result.text,"SYNTHETIC");
    assert.match(result.userAgent,/Edg\//);assert.equal(process.platform,"win32");
    console.log(JSON.stringify({...result,scope:"native Edge OPFS + IndexedDB; OS folder picker NOT_RUN",browserVersion:browser.version()}));
    await context.close();
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
