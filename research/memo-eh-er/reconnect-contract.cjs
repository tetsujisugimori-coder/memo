const {readFileSync}=require('node:fs');
const vm=require('node:vm');const assert=require('node:assert/strict');
const app=readFileSync(require('node:path').resolve(__dirname, '../../app.js'),'utf8');
const f=app.slice(app.indexOf('async function reconnectLocalSaveFolder()'),app.indexOf('async function disconnectLocalSaveFolder()'));
function setup({delay, dirFailure, initialPeer, state='saved'}={}){
let diskBinding='A', pendingIntent=false, approved=-123, finishRead, finishGrant, checked=0, read=0, blocked=0, records=[], persisted=0;
const mock={localFolderInitEpoch:0,localSaveTargetGeneration:1,localSavePermissionApprovedGeneration:approved,localSaveConfigVerified:true,
 canChangeLocalSaveFolder:()=>!mock.localFolderSelectionInProgress,localLegacyRecoveryHandle:null,localFolderSelectionInProgress:false,
 localDirectoryHandle:{name:'A',keys(){++read; return {next:()=>dirFailure?Promise.reject(Object.assign(new Error(),{name:'NotFoundError'})):new Promise(r=>finishRead=r)}}},
 localSaveRequestIsCurrent:()=>mock.localSaveConfigVerified,createLocalSaveRequest:()=>({directoryHandle:mock.localDirectoryHandle,targetBinding:'A'}),
 localSaveState:{status:state,lastSuccessAt:481,pendingChanges:false},setLocalSaveState(status,data,opts){if(opts?.persist!==false)++persisted;mock.localSaveState={...mock.localSaveState,...data,status}},
 startupJournal:{record:(...r)=>records.push(r)},performance,db:{},LOCAL_CONFIG_STORE_NAME:'S',window:{navigator:{userActivation:{isActive:true}}},
 localFs:{requestPermission(){return delay?new Promise(r=>finishGrant=r):Promise.resolve('granted')},verifyLocalTarget(){checked++;if(diskBinding!=='A')throw Object.assign(new Error(),{code:'local-target-changed'});if(pendingIntent)throw Object.assign(new Error(),{code:'write-intent-pending'});return {pendingChanges:false}}},
 startupResilience:{LIMITS:{localConfig:3000},withDeadline(action,ms,label){if(delay&&label==='reconnectPermission'){action();return new Promise((_,reject)=>setTimeout(()=>reject(Object.assign(new Error(),{code:'STARTUP_TIMEOUT'})),3));}return action()}},
 recordLocalConfigFailure(){},showLocalTargetWriteBlock(){blocked++;mock.localSaveState.status='save-unknown'},renderLocalFolderSettings(){},localFolderStatus:{textContent:''}
}; const run=vm.runInNewContext(f+';reconnectLocalSaveFolder',mock); if(initialPeer)diskBinding='B';
return {mock,run, finish:()=>finishRead(), doneGrant:()=>finishGrant('granted'),peer:()=>diskBinding='B', intent:()=>pendingIntent=true, summary:()=>({checked,read,blocked,persisted,approved:mock.localSavePermissionApprovedGeneration,status:mock.localSaveState.status})};}
(async()=>{
 let h=setup({delay:true});assert.equal(await h.run(),false);h.doneGrant();await new Promise(r=>setImmediate(r));assert.deepEqual(h.summary(),{checked:0,read:0,blocked:0,persisted:0,approved:-1,status:'permission-timeout'}); console.log('PASS late grant not borrowed');
 h=setup({initialPeer:true});assert.equal(await h.run(),false);assert.deepEqual(h.summary(),{checked:1,read:0,blocked:0,persisted:0,approved:-1,status:'error'});console.log('PASS already-swapped peer rejected');
 h=setup({dirFailure:true});assert.equal(await h.run(),false);assert.deepEqual(h.summary(),{checked:1,read:1,blocked:0,persisted:0,approved:-1,status:'error'});console.log('PASS not-found read yields no approval');
 h=setup();let pending=h.run();await new Promise(r=>setImmediate(r));assert.equal(await h.run(),false);h.finish();assert.equal(await pending,true);assert.deepEqual(h.summary(),{checked:2,read:1,blocked:0,persisted:0,approved:1,status:'connected-unverified'});console.log('PASS concurrent reconnect and false saved controls');
 h=setup();pending=h.run();await new Promise(r=>setImmediate(r));h.peer();h.finish();assert.equal(await pending,false);assert.deepEqual(h.summary(),{checked:2,read:1,blocked:0,persisted:0,approved:-1,status:'error'});console.log('PASS peer swap during directory read rejected');
 h=setup();pending=h.run();await new Promise(r=>setImmediate(r));h.intent();h.finish();assert.equal(await pending,false);assert.deepEqual(h.summary(),{checked:2,read:1,blocked:1,persisted:0,approved:-1,status:'save-unknown'});console.log('PASS peer write intent starting during directory read rejected');
})().catch(e=>{console.error(e);process.exitCode=1});
