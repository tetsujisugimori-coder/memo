"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {chromium, webkit} = require("playwright");
const {createServer} = require("./note-conflict-test-support.cjs");

async function run() {
  const engine = process.argv[2] || "edge";
  const originals = process.argv[3];
  const server = createServer(__dirname);
  const browser = await (engine === "webkit" ? webkit : chromium).launch(engine === "edge" ? {channel:"msedge", chromiumSandbox:true} : {});
  const checks = [];
  const check = (name, actual) => { assert.ok(actual, name); checks.push(name); };
  const sample = "history-sample";
  try {
    await new Promise(ok => server.listen(0, "127.0.0.1", ok));
    const origin = "http://127.0.0.1:" + server.address().port;
    async function open() {
      const ctx = await browser.newContext({acceptDownloads:true});
      await ctx.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await ctx.newPage();
      await page.goto(origin);
      await page.waitForFunction(() => db?.version === 8 && localSaveConfigVerified);
      return page;
    }
    async function pick(page, bytes) {
      await page.locator("#importMarkdownZipInput").setInputFiles({name:"fixture.zip",mimeType:"application/zip",buffer:bytes});
      await page.locator("#backupPreviewDialog").waitFor({state:"visible"});
      return page.evaluate(() => activeBackupPreview.plan.historyStatus);
    }
    async function exportZip(page) {
      const wait = page.waitForEvent("download");
      await page.evaluate(() => downloadMarkdownZip());
      return fs.readFile(await (await wait).path());
    }
    const src = await open();
    await src.evaluate(async id => {
      await createNote("Selected", "version in the ZIP", {id});
      await createNote("Retained", "unselected text", {id:"other-history-fixture"});
    }, sample);
    const issued = await exportZip(src);
    const data = originals ? await fs.readFile(path.join(originals,"old-portable.zip")) : issued;
    const chosenId = originals ? "bk-synthetic-deleted-note" : sample;
    if (originals) assert.equal(createHash("sha256").update(data).digest("hex"),"83c5af9a75ce52d8ab16206529dbfa98698dd5a27168f8c623a17c1c0a15b02b");
    const empty = await open();
    await empty.evaluate(() => {
      window.restoreWrites = 0;
      const start = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
        if (this.name === "memo-nexus" && mode === "readwrite") window.restoreWrites++;
        return start.call(this, stores, mode, ...args);
      };
    });
    check("unwitnessed archive blocked on fresh destination", await pick(empty,data) === "unknown");
    check("normal confirmation disabled", await empty.locator("#confirmBackupPreviewBtn").isDisabled());
    check("theme cannot enable a blocked package", await empty.locator("#backupPreviewContent input").count() === 0);
    const denied = await empty.evaluate(async () => {
      confirmBackupPreviewBtn.dispatchEvent(new MouseEvent("click"));
      try {await applyPortableBackupImport(activeBackupPreview.plan); return false;} catch {return true;}
    });
    check("commit guard rejects with zero ordinary write transactions", denied && await empty.evaluate(() => window.restoreWrites === 0));
    const rescue = await empty.context().newPage();
    await rescue.goto(new URL(await empty.locator("#backupRescueLink").getAttribute("href"),origin).href);
    const errors = [];
    rescue.on("pageerror", e => errors.push(e.message));
    async function rescueFile(bytes, name, targetTitle, sourceId) {
      await rescue.locator("#rescue-file").setInputFiles({name,mimeType:"application/octet-stream",buffer:bytes});
      await rescue.locator("#rescue-source").selectOption({label:targetTitle});
      const expectedBody = await rescue.locator("#rescue-text").textContent();
      check("decoded selected original " + name, expectedBody.length > 0);
      await rescue.locator("#prepare-rescue").click();
      await rescue.waitForFunction(() => !document.querySelector("#checkpoint").disabled);
      check("rescue requires checkpoint " + name, await rescue.locator("#confirm").isDisabled());
      await rescue.locator("#checkpoint").click();
      await rescue.locator("#confirm").click();
      await rescue.locator("#status").getByText(/復元完了・読戻し一致/).waitFor();
      await rescue.reload();
      await rescue.locator("#inspect").click();
      await rescue.waitForFunction(() => !document.querySelector("#export").disabled);
      const sourceHash = createHash("sha256").update(bytes).digest("hex");
      const found = await rescue.evaluate(async ({expectedBody,sourceId,sourceHash}) => {
        const s = await import("./storage.js"), d = await s.openWorkspace();
        try {
          const {state} = await s.inspectAndConfirm(d);
          return {newIds:state.notes.filter(n=>n.body===expectedBody && n.id!==sourceId).map(n=>n.id),
            oldPresent:state.notes.some(n=>n.id===sourceId), total:state.notes.length,
            provenance:state.notes.filter(n=>n.rescueOrigin?.noteId===sourceId &&
              n.rescueOrigin.sha256===sourceHash && n.body===expectedBody && n.id!==sourceId)
              .map(n=>n.rescueOrigin.format)};
        } finally {d.close();}
      },{expectedBody,sourceId,sourceHash});
      check("only selected note under fresh ID after reload " + name, !found.oldPresent && found.total===found.newIds.length && found.total>0);
      check("source identity and SHA-256 retained " + name, found.provenance.length===1 &&
        found.provenance[0]===(name.endsWith(".zip") ? "portable-zip" : "mnbackup-v1"));
    }
    await rescueFile(data, "old.zip", originals ? "BK fixture":"Selected", chosenId);
    if (originals) {
      await rescueFile(await fs.readFile(path.join(originals,"before-delete.mnbackup")), "old.mnbackup","BK fixture",chosenId);
    }
    check("quarantine leaves ordinary profile untouched", await empty.evaluate(async id =>
      window.restoreWrites === 0 && !(await getStoredNotes()).some(n=>n.id === id),chosenId));
    check("no errors in rescue controls", !errors.length);
    // Selecting a broken file must invalidate a previously prepared (uncommitted) rescue.
    await rescue.locator("#rescue-file").setInputFiles({name:"good.zip",mimeType:"application/zip",buffer:data});
    await rescue.locator("#rescue-source").selectOption({label:originals ? "BK fixture" : "Selected"});
    await rescue.locator("#prepare-rescue").click();
    await rescue.waitForFunction(() => !document.querySelector("#checkpoint").disabled);
    await rescue.locator("#rescue-file").setInputFiles({name:"broken.zip",mimeType:"application/zip",buffer:data.subarray(0,38)});
    await rescue.locator("#status").getByText(/停止しました/).waitFor();
    check("broken replacement cannot commit the previous selection", await rescue.locator("#checkpoint").isDisabled() &&
      await rescue.locator("#confirm").isDisabled() && await rescue.locator("#prepare-rescue").isDisabled());
    const secondArchive = await exportZip(src);
    check("each issued archive has its own byte fingerprint", !secondArchive.equals(issued));
    await src.evaluate(async id => {
      const t = db.transaction("notes","readwrite"), store = t.objectStore("notes");
      const q = store.get(id);
      q.onsuccess = () => store.put({...q.result, body:"confirmed body with skewed clock", revision:q.result.revision+1, updatedAt:1, bodyUpdatedAt:1});
      await new Promise((ok,no) => {t.oncomplete=ok;t.onabort=()=>no(t.error);});
    }, sample);
    check("locally issued archive with witnessed empty history qualifies", await pick(src,issued) === "verified");
    check("a misleading backup timestamp cannot enable a same-ID replacement", await src.locator("#confirmBackupPreviewBtn").isDisabled());
    check("past body can be inspected in quarantine", await src.locator("#backupRescueLink").isVisible());
    const protectedImport = await src.evaluate(async id => {
      const read = async () => (await getStoredNotes()).find(note => note.id === id);
      const before = await read();
      const report = await applyPortableBackupImport(activeBackupPreview.plan);
      return !report.saved && before.body === "confirmed body with skewed clock" && JSON.stringify(await read()) === JSON.stringify(before);
    }, sample);
    check("witnessed backup preserves exact current note and revision", protectedImport);
    await src.locator("#cancelBackupPreviewBtn").click();
    src.on("dialog", d => d.accept());
    await src.evaluate(async id => {await moveMemosToTrash([id]);await permanentlyDeleteMemos([id]);},sample);
    check("known later deletion matches independent witness", await pick(src,issued) === "verified");
    check("known deleted ID is skipped", await src.evaluate(id => activeBackupPreview.plan.noteDecisions.some(r=>r.id===id && r.kind==="skip"),sample));
    await src.evaluate(async id => {
      const tx = db.transaction("note-tombstones","readwrite");
      tx.objectStore("note-tombstones").delete(id);
      await new Promise((ok,no) => {tx.oncomplete=ok;tx.onabort=()=>no(tx.error);});
    }, sample);
    const stale = await src.evaluate(async () => {
      try { await applyPortableBackupImport(activeBackupPreview.plan); return false; } catch(e) {return e.code==="BACKUP_PREVIEW_STALE";}
    });
    check("history loss after preview stops commit", stale);
    await src.locator("#cancelBackupPreviewBtn").click();
    check("missing deletion row blocks entire package", await pick(src,issued)==="inconsistent" && await src.locator("#confirmBackupPreviewBtn").isDisabled());
    await src.reload();
    await src.waitForFunction(() => db?.version === 8 && localSaveConfigVerified);
    check("history gap still blocks after reload", await pick(src,issued) === "inconsistent");
    await src.locator("#cancelBackupPreviewBtn").click();
    const renewed = await exportZip(src);
    check("new export after a gap starts a new history epoch", await pick(src,issued) === "unknown");
    await src.locator("#cancelBackupPreviewBtn").click();
    check("only the new export qualifies in the new epoch", await pick(src,renewed) === "verified");
    await src.locator("#cancelBackupPreviewBtn").click();
    const assetZip = await src.evaluate(async () => {
      const day = "2026-12-01T00:00:00.000Z";
      const note = {id:"old-asset-owner",title:"Selected asset",createdAt:day,updatedAt:day};
      const asset = {id:"original-asset",fileName:"original-asset.png",originalFileName:"sample.png",mimeType:"image/png",kind:"image"};
      const files = [
        {name:"manifest.json",content:JSON.stringify({format:"memo-nexus-backup",version:2,exportedAt:day})},
        {name:"collections.json",content:"[]"}, {name:"tags.json",content:"[]"},
        {name:"notes/unselected.md",content:serializeLocalNote({...note,id:"unselected-asset-owner",title:"Unselected asset note"},"unselected body",[])},
        {name:"notes/selected.md",content:serializeLocalNote(note,"![file](attachment://original-asset)",[asset])}
      ];
      const bytes = async items => [...new Uint8Array(await (await makeZip(items)).arrayBuffer())];
      return {missing:await bytes(files), complete:await bytes([...files,{name:"assets/original-asset.png",content:Uint8Array.of(3,1,4)}])};
    });
    async function chooseAsset(bytes, name) {
      await rescue.locator("#rescue-file").setInputFiles({name,mimeType:"application/zip",buffer:Buffer.from(bytes)});
      await rescue.locator("#status").getByText(/救済候補/).waitFor();
      await rescue.locator("#rescue-source").selectOption({label:"Selected asset"});
      await rescue.locator("#prepare-rescue").click();
    }
    await chooseAsset(assetZip.missing, "missing-asset.zip");
    await rescue.locator("#status").getByText(/添付を確認できません/).waitFor();
    check("missing attachment prevents rescue", await rescue.locator("#checkpoint").isDisabled());
    await chooseAsset(assetZip.complete, "complete-asset.zip");
    await rescue.waitForFunction(() => !document.querySelector("#checkpoint").disabled || document.querySelector("#status").textContent.includes("停止しました"));
    assert.ok(await rescue.locator("#checkpoint").isEnabled(), await rescue.locator("#status").textContent());
    await rescue.locator("#checkpoint").click();
    await rescue.locator("#confirm").click();
    await rescue.locator("#status").getByText(/復元完了・読戻し一致/).waitFor();
    const asset = await rescue.evaluate(async () => {
      const s = await import("./storage.js"), d = await s.openWorkspace();
      try {
        const {state} = await s.inspectAndConfirm(d);
        const note = state.notes.find(n => n.title==="Selected asset");
        const file = state.attachments.find(a => a.memoId===note.id);
        return {owner:note.id,asset:file.id,linked:note.body.includes("attachment://"+file.id),
          unselectedPresent:state.notes.some(n => n.title === "Unselected asset note"),
          bytes:[...new Uint8Array(await file.blob.arrayBuffer())]};
      } finally {d.close();}
    });
    check("rescue rekeys note and attachment and preserves bytes", asset.owner!=="old-asset-owner" && asset.asset!=="original-asset" &&
      asset.linked && String(asset.bytes)==="3,1,4");
    check("unselected manuscript never enters quarantine", !asset.unselectedPresent);
    check("final ordinary write count remains zero", await empty.evaluate(() => window.restoreWrites===0));
    console.log(JSON.stringify({browser:browser.version(),engine,checks,originalsUsed:Boolean(originals)}));
  } finally {await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
