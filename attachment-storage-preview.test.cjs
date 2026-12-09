const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('./attachment-storage-preview.js');
const input = (blob, extra) => ({id:'asset-a',memoId:'memo-a',fileName:'資料 ①.txt',mimeType:'Text/Plain',size:blob.size,kind:'file',source:{tag:'synthetic'},blob,...extra});
test('candidate DB name is isolated and opt-in is exact scheme, host and port', () => {
  assert.equal(codec.databaseName(codec.ORIGIN), codec.PREVIEW);
  for (const origin of ['http://localhost:18737','https://127.0.0.1:18737','http://127.0.0.1:18738','https://example.com'])
    assert.equal(codec.databaseName(origin),'memo-nexus');
});
test('exact byte range, Japanese name and metadata, old Blob identity', async () => {
  const backing = Uint8Array.of(222,97,98,99,173);
  const old = input(new Blob([backing.subarray(1,4)],{type:'text/plain'}));
  assert.equal(codec.asBlob(old),old);
  assert.equal(await codec.encode(old,'https://example.com'),old);
  const newRecord = await codec.encode(old,codec.ORIGIN);
  assert.deepEqual([...new Uint8Array(newRecord.buffer)],[97,98,99]);
  assert.ok(!Object.hasOwn(newRecord,'blob'));
  const decoded = codec.asBlob(newRecord);
  assert.deepEqual(decoded,old);
  assert.equal(await decoded.blob.text(),'abc');
});
test('empty is lossless and malformed or dual records reject', async () => {
  const fallback = input(new Blob([]));
  const record = await codec.encode(fallback,codec.ORIGIN);
  assert.equal(codec.asBlob(record).blob.size,0);
  for (const invalid of [{...record,storageFormat:'unknown'},{...record,size:1},{...record,buffer:new Uint8Array(0)},{...record,blob:new Blob([])}])
    assert.throws(() => codec.asBlob(invalid));
  await assert.rejects(codec.encode({...fallback,size:5},codec.ORIGIN));
});
