// Isolated research only: no external network, no product data, no migration.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const oldCommit = '4237b93735acb62e7e95934348119612c5188bce';
const newCommit = '90d6cec5ed9426a57b8b01696cdc7321015f0b0a';
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-origin-test-'));
function extract(commit, destination) {
  fs.mkdirSync(destination);
  const archive = execFileSync('git', ['archive', commit], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', destination], { input: archive, maxBuffer: 1024 * 1024 });
}
function serve() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const match = /^\/(old|new)\/(.*)$/.exec(url.pathname);
      if (!match) { res.writeHead(404).end(); return; }
      const base = path.join(tmp, match[1]);
      const filename = path.resolve(base, decodeURIComponent(match[2] || 'index.html'));
      if (!filename.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json' }[path.extname(filename)] || 'application/octet-stream';
      fs.readFile(filename, (err, data) => { if (err) return res.writeHead(404).end(); res.writeHead(200, {'Content-Type':type, 'Cache-Control':'no-store'}).end(data); });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function write(page, value) {
  return page.evaluate(value => new Promise((resolve,reject) => {
    const open = indexedDB.open('memo-nexus');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('notes','readwrite');
      tx.objectStore('notes').put(value);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = tx.onerror = () => reject(tx.error);
    };
  }),value);
}
async function read(page, id) {
  return page.evaluate(id => new Promise((resolve,reject) => {
    const open = indexedDB.open('memo-nexus');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('notes','readonly'), request = tx.objectStore('notes').get(id);
      request.onsuccess = () => { const result = request.result; db.close(); resolve(result); };
      request.onerror = () => reject(request.error);
    };
  }),id);
}
async function main() {
  extract(oldCommit,path.join(tmp,'old')); extract(newCommit,path.join(tmp,'new'));
  const a = await serve(), b = await serve();
  let browser;
  try {
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless:true, args:['--no-sandbox']});
    const context = await browser.newContext({serviceWorkers:'block'});
    const originA = `http://127.0.0.1:${a.address().port}`, originB = `http://127.0.0.1:${b.address().port}`;
    await context.route('**/*', route => {
      const url = route.request().url();
      return url.startsWith(originA + '/') || url.startsWith(originB + '/') ? route.continue() : route.abort();
    });
    const old = await context.newPage(), same = await context.newPage(), isolated = await context.newPage();
    for (const [page,url] of [[old,`${originA}/old/`],[same,`${originA}/new/`],[isolated,`${originB}/new/`]]) {
      await page.goto(url,{waitUntil:'load'});
      await page.waitForFunction(() => indexedDB.databases().then(x => x.some(d => d.name === 'memo-nexus')),null,{timeout:15000});
    }
    const record = {id:'srl-origin-test-only',title:'synthetic',body:'NEW',generation:2};
    const stale = {...record,body:'OLD',generation:1};
    await write(same,record); const sameBefore = await read(same,record.id);
    await write(old,stale); const sameAfter = await read(same,record.id);
    await write(isolated,record); const isolatedBefore = await read(isolated,record.id);
    await write(old,stale); const isolatedAfter = await read(isolated,record.id);
    const result = {kind:'isolated real Chromium IndexedDB, synthetic records, direct writes',time:new Date().toISOString(),browser:browser.version(),oldCommit,newCommit,oldOrigin:originA,newOrigin:originB,serviceWorkers:'blocked',sameOrigin:{before:sameBefore,after:sameAfter,beforeHash:digest(sameBefore),afterHash:digest(sameAfter),rollbackObserved:sameAfter.body==='OLD'},differentOrigin:{before:isolatedBefore,after:isolatedAfter,beforeHash:digest(isolatedBefore),afterHash:digest(isolatedAfter),unchanged:digest(isolatedBefore)===digest(isolatedAfter)}};
    console.log(JSON.stringify(result,null,2));
    if (!result.sameOrigin.rollbackObserved || !result.differentOrigin.unchanged) process.exitCode=1;
    await context.close();
  } finally {
    if (browser) await browser.close();
    await Promise.all([new Promise(r=>a.close(r)),new Promise(r=>b.close(r))]);
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;fs.rmSync(tmp,{recursive:true,force:true});});
