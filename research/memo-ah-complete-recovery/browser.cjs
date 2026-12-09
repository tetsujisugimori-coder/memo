const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const target=process.env.MEMO_PREVIEW || 'http://127.0.0.1:8767/backup-workspace/';
const dir=process.env.PROOF_DIR;
const file=process.env.SYNTHETIC_FIXTURE, record=process.env.TEST_RECEIPT;
if(!dir||!file||!record) throw Error('Only use explicitly selected synthetic PROOF_DIR, SYNTHETIC_FIXTURE, TEST_RECEIPT');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const compare=async (page, payload, restore)=>{
 return page.evaluate(async ({payload,restore})=>{
  const S=await import('/backup-workspace/storage.js'), C=await import('/backup-workspace/archive.js');
  const raw=new Blob([new Uint8Array(payload)]), good=await C.decode(raw);
  const db=await S.openWorkspace();
  const before=await S.currentWorkspace(db);
  const first=performance.now();
  if(restore){
    if(before.id!==null || before.state.notes.length!==0)throw Error('NOT_EMPTY');
    await S.requireFreshProfile();
    const p=await S.preview(db,raw,good);
    await S.checkpoint(db,p); await S.commit(db,p,true);
  }
  const wrote=performance.now();
  const v=await S.inspectAndConfirm(db);
  const roles=[...C.stores.filter(k=>k!=='attachments'),'drafts'];
  const order=(rows,key)=>[...rows].sort((a,b)=>a[key]<b[key]?-1:a[key]>b[key]?1:0);
  for(const k of roles)if(!C.same(order(v.state[k],k==='note-tombstones'?'noteId':'id'),order(good.state[k],k==='note-tombstones'?'noteId':'id')))throw Error(k);
  if(v.state.theme!==good.state.theme)throw Error('theme');
  const a=order(v.state.attachments,'id'), e=order(good.state.attachments,'id');
  if(a.length!==e.length || new Set(a.map(x=>x.id)).size!==a.length)throw Error('attachment count');
  for(let i=0;i<a.length;i++){
    const {blob:x,...xm}=a[i],{blob:y,...ym}=e[i];
    const xb=new Uint8Array(await x.arrayBuffer()),yb=new Uint8Array(await y.arrayBuffer());
    if(x.type!==y.type||!C.same(xm,ym)||xb.length!==yb.length||xb.some((b,j)=>b!==yb[j])||await C.sha(x)!==await C.sha(y))throw Error('attachment equality');
  }
  const tombstones=new Set(v.state['note-tombstones'].map(x=>x.noteId));
  if(v.state.notes.some(n=>tombstones.has(n.id)))throw Error('RESURRECTION');
  const bad=Uint8Array.from(payload);bad[bad.length-1]^=1;
  let rejected=false;try{await C.decode(new Blob([bad]))}catch{rejected=true}
  if(!rejected||(await S.inspectAndConfirm(db)).id!==v.id)throw Error('CORRUPT_INPUT');
  db.close();
  return {id:v.id,notes:v.state.notes.length,trashed:v.state.notes.filter(x=>x.deletedAt!=null).length,
    attachments:a.length,collections:v.state.collections.length,tags:v.state.tags.length,tombstones:tombstones.size,theme:v.state.theme,
    restoreMs:Math.round(wrote-first), negative:'same-size tail change rejected, committed destination unchanged'};
 },{payload,restore});
};
(async()=>{
 await fs.mkdir(dir+'/stage',{recursive:true});
 const raw=await fs.readFile(file), rc=await fs.readFile(record), known=digest(rc);
 assert.equal(digest(raw),'cff5082e58e86d724f5afdd4a0c19acc9cb65d482902d332dea649b9a0f28a9c');
 const n=raw.readUInt32LE(8), m=JSON.parse(raw.subarray(76,76+n));
 let at=76+n;for(const f of m.inventory){assert.equal(digest(raw.subarray(at,at+=f.size)),f.sha256)}assert.equal(at,raw.length);
 const payload=[...raw];
 for(const [name,engine,executablePath] of [['chromium',chromium,process.env.ISOLATED_CHROMIUM],['wpe',webkit,process.env.ISOLATED_WPE]]){
  if(process.env.TEST_ENGINE&&process.env.TEST_ENGINE!==name)continue;
  const options={headless:true,executablePath,args:name==='chromium'?['--no-sandbox']:[]};
  const profile=await fs.mkdtemp(dir+'/profile-'+name+'-');
  const c=await engine.launchPersistentContext(profile,options);
  try{
   for(const w of process.env.TEST_WIDTH?[Number(process.env.TEST_WIDTH)]:(process.env.SKIP_UI?[]:[1280,390])){
    const page=await c.newPage();await page.setViewportSize({width:w,height:870});await page.goto(target);
    const result=page.locator('#recovery-check-result'), run=page.locator('#recovery-check-run');
    const check=async (state)=>{await run.click();await result.locator('xpath=self::*[@data-state="'+state+'"]').waitFor({timeout:15000})};
    await page.locator('#recovery-check-bundle').setInputFiles(file);await check('salvage-only');
    await page.locator('#recovery-check-receipt').setInputFiles(record);
    await page.locator('#recovery-check-hash').fill('0'.repeat(64));await page.locator('#recovery-check-minimum').fill('1');await check('blocked');
    await page.locator('#recovery-check-hash').fill(known);await page.locator('#recovery-check-minimum').fill('2');await check('blocked');
    await page.locator('#recovery-check-minimum').fill('1');await check('matches');
    assert((await result.innerText()).includes('まだ復旧していません'));
    assert((await page.evaluate(()=>indexedDB.databases())).length===0);
    const bad=Buffer.from(raw);bad[bad.length-1]^=1;
    await page.locator('#recovery-check-bundle').setInputFiles({name:'bad.mnbackup',mimeType:'application/octet-stream',buffer:bad});
    await check('blocked');
    await page.locator('#recovery-check-bundle').setInputFiles(file);await check('matches');
    await page.locator('#recovery-check').screenshot({path:dir+'/stage/'+name+'-'+w+'.png'});
    console.log(JSON.stringify({engine:name,width:w,G:'PASS',cases:5,noDbCreated:true}));
    if(process.env.UI_ONLY) { await c.close(); break; }
    await page.close();
   }
   if(process.env.UI_ONLY) continue;
   const pg=await c.newPage(); await pg.goto(target);
   const before=await compare(pg,payload,true);console.log(JSON.stringify({engine:name,D:'RESTORE',...before,members:m.inventory.length}));
   await c.close();
   const again=await engine.launchPersistentContext(profile,options);
   try{const pg=await again.newPage();await pg.goto(target);const after=await compare(pg,payload,false);assert.equal(after.id,before.id);console.log(JSON.stringify({engine:name,D:'PROCESS_RESTART',...after}));}
   finally {await again.close()}
  }finally{await c.close().catch(()=>{})}
 }
})().catch(e=>{console.error(e);process.exit(1)});
