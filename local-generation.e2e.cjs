"use strict";
// Edge OPFS fixture: exercises the product controls; the OS picker is replaced deliberately.
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const {parseStoredZipEntries} = require("./markdown-bundle-utils.js");
const {verifyPortableFiles} = require("./backup-bundle-utils.js");
const origin = "http://127.0.0.1:49612";

async function run() {
  const browser = await chromium.launch({channel:process.env.GENERATION_CHANNEL || "msedge", chromiumSandbox:true});
  const context = await browser.newContext({serviceWorkers:"block"});
  try {
    await context.route("**/*",async route => {
      const uri = new URL(route.request().url());
      if (uri.origin !== origin) return route.abort();
      const file = path.resolve(__dirname, "." + (uri.pathname === "/" ? "/index.html" : uri.pathname));
      if (!file.startsWith(__dirname + path.sep)) return route.abort();
      const contentType = file.endsWith(".html") ? "text/html" : file.endsWith(".js") ? "text/javascript" :
        file.endsWith(".css") ? "text/css" : "application/octet-stream";
      try { await route.fulfill({contentType,body:await fs.readFile(file)}); }
      catch { await route.fulfill({status:404,body:""}); }
    });
    const page = await context.newPage();
    page.on("dialog",dialog=>dialog.accept());
    await page.addInitScript(()=>{
      window.showDirectoryPicker = async () => window.__generationFixture;
    });
    await page.goto(origin);
    await page.locator("#appStartupGuard").waitFor({state:"hidden"});
    await page.evaluate(async ()=>{
      const root = await navigator.storage.getDirectory();
      const old = await root.getDirectoryHandle("old",{create:true});
      const receipt = await localFs.selectLocalTarget(db,LOCAL_CONFIG_STORE_NAME,old,
        (a,b)=>a.isSameEntry(b),()=>true,undefined,{updateSettings:true});
      const file = await old.getFileHandle("sentinel",{create:true});
      const out = await file.createWritable();
      await out.write("synthetic unchanged"); await out.close();
      window.__priorBinding=receipt.binding;
      window.__generationFixture=await root.getDirectoryHandle("new",{create:true});
    });
    const click = id => page.locator("#"+id).evaluate(button=>button.click());
    const waitStatus = text => page.waitForFunction(text=>document.getElementById("localGenerationStatus").textContent.includes(text),text,{timeout:15000});
    await click("localGenerationSaveButton");
    await waitStatus("全ファイルと完了マーカー");
    const download = page.waitForEvent("download");
    await click("localGenerationVerifyButton");
    const zip = await download;
    const bytes = await fs.readFile(await zip.path());
    const entries = parseStoredZipEntries(new Uint8Array(bytes));
    await verifyPortableFiles(entries);
    assert(entries.some(entry=>entry.name==="manifest.json"));
    assert(entries.some(entry=>entry.name.startsWith("notes/")));
    const evidence = await page.evaluate(async ()=>{
      const root = await navigator.storage.getDirectory();
      const old = await root.getDirectoryHandle("old");
      const source = await (await old.getFileHandle("sentinel")).getFile();
      let code;
      try { await localFs.claimWriteIntent(db,LOCAL_CONFIG_STORE_NAME,"synthetic",window.__priorBinding); }
      catch(error){code=error.code;}
      const selected=window.__generationFixture;
      const ledger=await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,selected);
      const directoryName=(await selected.keys().next()).value;
      const dir=await selected.getDirectoryHandle(directoryName);
      const marker=await dir.getFileHandle("complete.json");
      const out=await marker.createWritable(); await out.write("tampered"); await out.close();
      const invalid=await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,selected);
      return {previous:await source.text()==="synthetic unchanged",code,
        original:ledger.status,modified:invalid.status,returnedData:Boolean(invalid.files)};
    });
    assert.deepEqual(evidence,{previous:true,code:"local-generation-retired",original:"completed",modified:"external-change",returnedData:false});
    await click("localGenerationVerifyButton");
    await waitStatus("目録と現在のファイルが一致しません");
    const cutoffs=await page.evaluate(async()=>{
      const result=[];
      const root=await navigator.storage.getDirectory();
      const files=await buildPortableBackupZipFiles();
      for(const cut of ["part-00001.bin","before-marker","after-marker","unwritten"]){
        const dest=await root.getDirectoryHandle("cut-"+cut,{create:true});
        const original=FileSystemFileHandle.prototype.createWritable;
        const originalKeys=FileSystemDirectoryHandle.prototype.keys;
        let scans=0;
        if(cut==="unwritten"){
          FileSystemDirectoryHandle.prototype.keys=function(){
            if(this.name===dest.name && ++scans===2) throw new Error("fixture-before-first-write");
            return originalKeys.call(this);
          };
        }
        FileSystemFileHandle.prototype.createWritable=async function(...args) {
          const name=this.name;
          if(name==="complete.json" && cut==="before-marker") throw new Error("fixture-before-marker");
          const stream=await original.apply(this,args);
          if(name===cut || (name==="complete.json" && cut==="after-marker")) {
            return {write:v=>stream.write(v),abort:()=>stream.abort(),close:async()=>{
              await stream.close(); throw new Error("fixture-post-close");
            }};
          }
          return stream;
        };
        let interrupted=false;
        try { await MemoNexusLocalGeneration.save(db,LOCAL_CONFIG_STORE_NAME,dest,files,MAX_IMPORT_ZIP_BYTES); }
        catch(e){interrupted=e.message.startsWith("fixture-");}
        finally {
          FileSystemFileHandle.prototype.createWritable=original;
          FileSystemDirectoryHandle.prototype.keys=originalKeys;
        }
        const check=await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,dest);
        result.push({cut,interrupted,status:check.status,recoveryData:Boolean(check.files)});
      }
      return result;
    });
    assert.deepEqual(cutoffs.map(x=>x.status),["partial","partial-or-changed","unconfirmed","unwritten"]);
    assert(cutoffs.every(x=>x.interrupted && !x.recoveryData));
    await page.evaluate(async()=>{
      await localFs.putConfig(db,LOCAL_CONFIG_STORE_NAME,"state",{status:"save-unknown",pendingChanges:true,errorCode:"write-outcome-unknown"});
      await localFs.putConfig(db,LOCAL_CONFIG_STORE_NAME,"writeIntent","synthetic-prior-unknown");
      window.__fingerprint=async directory=>{
        const rows=[];
        async function walk(current,prefix){
          for await(const [name,h] of current.entries()){
            const key=prefix+name;
            if(h.kind==="directory") {rows.push([key,"directory"]);await walk(h,key+"/");}
            else {
              const file=await h.getFile();
              rows.push([key,file.size,file.lastModified,await sha256FileBytes(file)]);
            }
          }
        }
        await walk(directory,"");
        return sha256FileBytes(new Blob([JSON.stringify(rows.sort((a,b)=>a[0].localeCompare(b[0]))) ]));
      };
    });
    const restarts=[];
    for(const [source,expected] of [["cut-part-00001.bin","partial"],["cut-unwritten","unwritten"],
      ["new","external-change"],["old","legacy-unknown"],["cut-after-marker","unconfirmed"]]){
      const before = await page.evaluate(async source=>{
        const root=await navigator.storage.getDirectory();
        const old=await root.getDirectoryHandle(source);
        const verified=await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,old);
        window.__generationFixture=await root.getDirectoryHandle("restart-"+source,{create:true});
        document.getElementById("localGenerationStatus").textContent="";
        return {status:verified.status,hash:await __fingerprint(old)};
      },source);
      assert.equal(before.status,expected);
      await click("localGenerationSaveButton");
      await waitStatus("全ファイルと完了マーカー");
      const after=await page.evaluate(async source=>{
        const root=await navigator.storage.getDirectory(),old=await root.getDirectoryHandle(source);
        return {hash:await __fingerprint(old),
          sourceStatus:(await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,old)).status,
          newStatus:(await MemoNexusLocalGeneration.verifySelected(db,LOCAL_CONFIG_STORE_NAME,window.__generationFixture)).status,
          unknown:(await localFs.getConfig(db,LOCAL_CONFIG_STORE_NAME,"state")).status==="save-unknown",
          intent:(await localFs.getConfig(db,LOCAL_CONFIG_STORE_NAME,"writeIntent"))==="synthetic-prior-unknown"};
      },source);
      assert.equal(after.hash,before.hash);
      assert.equal(after.sourceStatus,expected);
      assert.equal(after.newStatus,"completed");
      assert(after.unknown && after.intent);
      restarts.push({sourceStatus:expected,newStatus:after.newStatus,sourceFingerprintUnchanged:true,oldIntentRetained:true});
    }
    console.log(JSON.stringify({engine:browser.version(),fixture:"Edge OPFS",zipEntries:entries.length,zipBytes:bytes.length,...evidence,cutoffs,restarts}));
  } finally { await context.close(); await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
