"""Qualification: actual product, synthetic loopback only. Needs Playwright for Python."""
import argparse, base64, json, os, threading, tempfile
from functools import partial
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = 'http://127.0.0.1:18737'
FIXTURE = bytes([0,100,200,255,7])
A = dict(id='dw-one',memoId='dw-memo',fileName='資料 ①.txt',mimeType='text/plain',kind='file',size=len(FIXTURE))
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
def fixture(nid, values, bad=False):
    items=[]
    for k,b in enumerate(values):
        items.append(dict(id=f'{nid}-asset{k}',memoId=nid,fileName=f'日本語{ k }.txt',mimeType='text/plain',
            size=len(b),kind='file',blob=dict(__memoNexusBinary='base64',mimeType='text/plain',size=len(b)+int(bad),data=base64.b64encode(b).decode())))
    return dict(format='memo-nexus-emergency-readonly',version=1,exportedAt='2026-12-09T01:02:03Z',
       statuses={k:'collected' for k in ('notes','collections','attachments','tags')},
       stores=dict(notes=[dict(id=nid,title=nid,body='fixture text',collectionId='system-unclassified',tags=[])],
                   collections=[],attachments=items,tags=[]))

def run(engine, executable, receipts):
  def record(key,result=True): receipts.append(dict(test=key,result=result))
  with tempfile.TemporaryDirectory(prefix='memo-dw-eg-') as profile, sync_playwright() as pw:
    opts=dict(headless=True, executable_path=executable, timeout=20000)
    if engine=='chromium': opts['args']=['--no-sandbox']
    launcher=getattr(pw,engine)
    def start():
        ctx=launcher.launch_persistent_context(profile,**opts)
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(ORIGIN+'/') or r.request.url.startswith('blob:') else r.abort())
        p=ctx.pages[0]
        p.goto(ORIGIN+'/index.html',wait_until='domcontentloaded')
        p.wait_for_function("typeof db !== 'undefined' && db && db.name === 'memo-nexus-local-preview-dw-v1'",timeout=15000)
        return ctx,p
    ctx,p=start()
    try:
      data=p.evaluate("""async ({meta,bytes})=>{
        const note=await createNote('DW temporary memo','DW content',{id:meta.memoId,collectionId:'system-unclassified'});
        await putAttachments([{...meta,blob:new Blob([new Uint8Array(bytes)],{type:meta.mimeType})}]);
        const tx=db.transaction('attachments','readwrite');
        const done=new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no;});
        tx.objectStore('attachments').put({...meta,id:'dw-old',blob:new Blob(['abc'],{type:'text/plain'}),size:3});
        await done;
        const rows=await startupResilience.readStore(db,'attachments');
        return {body:note.body, rows:rows.map(x=>[x.id,x.storageFormat??null,x.buffer ? [...new Uint8Array(x.buffer)] : null]), reads:await Promise.all((await getAttachmentsForMemo(meta.memoId)).map(async row=>[row.id,row.fileName,row.mimeType,...new Uint8Array(await row.blob.arrayBuffer())]))};
      }""",{'meta':A,'bytes':list(FIXTURE)})
      assert data['body']=='DW content' and ['dw-one','arraybuffer-v1',list(FIXTURE)] in data['rows'] and ['dw-old',None,None] in data['rows'],data
      assert ['dw-one','資料 ①.txt','text/plain',*FIXTURE] in data['reads'] and ['dw-old','資料 ①.txt','text/plain',97,98,99] in data['reads']
      record('NORMAL_OLD_AND_NEW')
      pair=p.evaluate("""async()=> {
        const e=await startupResilience.collectEmergencyBackup({db});
        const z=await buildPortableBackupZipFiles();
        return {external:e.stores.attachments.map(a=>[a.id,a.blob?.data,Object.hasOwn(a,'buffer'),a.fileName]),
          zip:z.length ?? Object.keys(z).length, hasCandidateDb:(await indexedDB.databases()).some(x=>x.name==='memo-nexus-local-preview-dw-v1'),
          oldDbAbsent:!(await indexedDB.databases()).some(x=>x.name==='memo-nexus')};
      }""")
      assert pair['oldDbAbsent'] and pair['hasCandidateDb'] and pair['zip']>0 and all(not item[2] for item in pair['external']),pair
      assert ['dw-one',base64.b64encode(FIXTURE).decode(),False,'資料 ①.txt'] in pair['external'] and ['dw-old','YWJj',False,'資料 ①.txt'] in pair['external'],pair
      record('EMERGENCY_EXPORT_OLD_WIRE_AND_ZIP_GENERATES',pair['zip'])
      e=ctx.new_page()
      e.goto(ORIGIN+'/emergency-restore.html',wait_until='domcontentloaded')
      def ui(nid,values):
        e.locator('#emergencyFile').set_input_files(dict(name='fixtures.json',mimeType='application/json',buffer=json.dumps(fixture(nid,values)).encode()))
        e.get_by_text('形式検証OK').wait_for(timeout=8000)
        e.locator('#restoreConfirm').check()
        e.locator('#restoreRun').click()
        e.get_by_text('復元完了：追加',exact=False).wait_for(timeout=12000)
      ui('dw-zero',[])
      ui('dw-single',[FIXTURE])
      ui('dw-multi',[b'',b'abc'])
      def read(p):
        return p.evaluate("""async()=> {
          const [rows,notes]=await Promise.all([startupResilience.readStore(db,'attachments'),startupResilience.readStore(db,'notes')]);
          return {ids:notes.map(n=>[n.id,n.body]),raw:rows.filter(r=>r.buffer).map(r=>[r.id,r.memoId,r.size,[...new Uint8Array(r.buffer)]])};
        }""")
      before=read(p)
      assert ['dw-zero','fixture text'] in before['ids'] and ['dw-single','fixture text'] in before['ids'] and ['dw-multi','fixture text'] in before['ids'],before
      assert ['dw-single-asset0','dw-single',5,list(FIXTURE)] in before['raw'] and ['dw-multi-asset0','dw-multi',0,[]] in before['raw'] and ['dw-multi-asset1','dw-multi',3,[97,98,99]] in before['raw'],before
      record('EMERGENCY_UI_0_1_2_ATTACHMENTS_DIRECT_DB')
      outcome=e.evaluate("""async(value)=>{try{await MemoNexusEmergencyRestore.restoreMissingOnly(MemoNexusEmergencyRestore.parseBackup(value),indexedDB);return 'UNEXPECTED'}catch(e){return e.message}}""",fixture('dw-malformed',[b'x'],True))
      assert 'バイト数' in outcome,outcome
      assert read(p)==before
      record('MALFORMED_REJECT_PRESERVES_PRIOR_STATE')
      outcome=e.evaluate("""async(value)=>{
        const add=IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add=function (...args) {
          if(this.name==='attachments') throw new DOMException('synthetic quota','QuotaExceededError');
          return add.apply(this,args);
        };
        try{await MemoNexusEmergencyRestore.restoreMissingOnly(MemoNexusEmergencyRestore.parseBackup(value),indexedDB);return 'UNEXPECTED'}
        catch(e){return e.name} finally{IDBObjectStore.prototype.add=add;}
      }""",fixture('dw-quota',[b'a']))
      assert outcome=='QuotaExceededError' and read(p)==before,outcome
      record('QUOTA_ABORT_PRESERVES_PRIOR_STATE')
      e.close()
    finally: ctx.close()
    ctx,p=start()
    try:
      assert read(p)==before
      record('BROWSER_RESTART_EXACT_READBACK')
    finally: ctx.close()

if __name__=='__main__':
    a=argparse.ArgumentParser()
    a.add_argument('engine',choices=['chromium','webkit'])
    a.add_argument('executable')
    args=a.parse_args()
    server=ThreadingHTTPServer(('127.0.0.1',18737),partial(Handler,directory=ROOT))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    out=[]
    try: run(args.engine,args.executable,out)
    finally: print(json.dumps(out,ensure_ascii=False,indent=2));server.shutdown()
