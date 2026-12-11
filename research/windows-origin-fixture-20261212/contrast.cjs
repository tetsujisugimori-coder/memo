// Synthetic-only origin boundary experiment. Does not load Memo-Nexus.
const { chromium } = require('playwright');
const http = require('node:http');
const assert = require('node:assert/strict');
async function server() {
  const s = http.createServer((req,res) => { res.writeHead(200, {'content-type':'text/html','cache-control':'no-store'}); res.end('<!doctype html><title>Synthetic fixture</title>'); });
  await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)}); return s;
}
async function db(page, operation, value) {
  return page.evaluate(({operation,value})=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('srl-synthetic-only',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('records',{keyPath:'id'});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{ const db=req.result; const tx=db.transaction('records',operation==='put'?'readwrite':'readonly'); let result;
      const request=operation==='put'?tx.objectStore('records').put(value):tx.objectStore('records').get('synthetic');
      request.onsuccess=()=>{result=request.result}; request.onerror=()=>reject(request.error);
      tx.oncomplete=()=>{db.close();resolve(result)}; tx.onabort=tx.onerror=()=>{db.close();reject(tx.error)};
    };
  }),{operation,value});
}
(async()=>{
 const a=await server(),b=await server(); let browser;
 try {
  const oa=`http://127.0.0.1:${a.address().port}`,ob=`http://127.0.0.1:${b.address().port}`;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',route=>{const u=route.request().url();return u.startsWith(oa+'/')||u.startsWith(ob+'/')?route.continue():route.abort()});
  const old=await context.newPage(),same=await context.newPage(),separate=await context.newPage();
  await old.goto(oa+'/old'); await same.goto(oa+'/new'); await separate.goto(ob+'/new');
  const fresh={id:'synthetic',body:'NEW',generation:2}, stale={id:'synthetic',body:'OLD',generation:1};
  await db(same,'put',fresh); await db(separate,'put',fresh);
  const a0=await db(same,'get'),b0=await db(separate,'get');
  await db(old,'put',stale);
  const a1=await db(same,'get'),b1=await db(separate,'get');
  assert.deepEqual(a0,fresh); assert.deepEqual(b0,fresh); assert.deepEqual(a1,stale); assert.deepEqual(b1,fresh);
  console.log(JSON.stringify({result:'PASS',scope:'synthetic fixture only; not Memo-Nexus',time:new Date().toISOString(),browser:browser.version(),playwright:require('playwright/package.json').version,sameOrigin:{before:a0,after:a1},differentOrigin:{before:b0,after:b1},serviceWorkers:'blocked'},null,2));
  await context.close();
 } finally { if(browser) await browser.close(); await Promise.all([new Promise(r=>a.close(r)),new Promise(r=>b.close(r))]); }
})().catch(e=>{console.error(e);process.exitCode=1});

