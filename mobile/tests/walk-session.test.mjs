import assert from 'node:assert/strict';
import test from 'node:test';
import {createWalkStore,decodeSavedWalk,elapsedWalk} from '../src/walks/session.ts';

const id='00000000-0000-4000-8000-000000000001';
const request={city:'minsk',start:{lat:53.9,lon:27.56},start_at:'2026-11-24T11:00:00Z',budget_minutes:90,pace:'normal',categories:[],include_geometry:true,seed:42};
const stop={place_id:7,name:'Ратуша',location:request.start,arrival:request.start_at,departure:'2026-11-24T11:10:00Z',visit_seconds:600,incoming_leg:{walk_seconds:0,distance_m:0},hours_unconfirmed:false,price_unconfirmed:false};
const variant={variant_id:'v1',profile:'best_match',labels:[],stops:[stop],totals:{walk_seconds:0,visit_seconds:600,total_seconds:600,distance_m:0,cost_minor:0,currency:'BYN',cost_complete:true,stops_count:1,unverified_stops_count:0},explanation:{text:'Маршрут',hours_unconfirmed_count:0,prices_unconfirmed_count:0,category_counts:{}},geometry:null};
const outcome={visit:{id:19,place_id:7,photo_id:id,status:'confirmed',created_at:request.start_at,confirmed_at:request.start_at},xp_awarded:0};
function setup(){
 const slots=[null,null];let fail=false;
 const files={read:async n=>slots[n],write:async(n,data)=>{if(fail){slots[n]='partial';throw Error('disk full');}slots[n]=data;}};
 return {slots,files,setFail:v=>{fail=v;},store:createWalkStore('https://api.test',1,files)};
}
test('walk restores account-bound snapshot, pause and 0-XP progress after restart',async()=>{
 const {store,files,slots}=setup();
 await store.start(id,request,variant,'Europe/Minsk',1000);
 await store.pause(id,3000);
 const restarted=createWalkStore('https://api.test',1,files);
 assert.equal(elapsedWalk(await restarted.read(),9000),2000);
 await restarted.resume(id,9000);
 await restarted.confirm(id,outcome);await restarted.confirm(id,outcome);
 const saved=await restarted.read();assert.deepEqual(saved.visits,{'7':19});
 assert.equal(elapsedWalk(saved,11000),4000);
 assert.throws(()=>decodeSavedWalk(slots[saved.revision%2],'https://api.test',2));
 assert.throws(()=>decodeSavedWalk(slots[saved.revision%2],'https://other.test',1));
 await restarted.finish(id,11000);
 assert.equal(elapsedWalk(await restarted.read(),50000),4000);
 const next='00000000-0000-4000-8000-000000000002';
 await assert.rejects(restarted.start(next,request,variant,'Europe/Minsk',12000));
 const finished=await restarted.read();
 await restarted.reconcile(finished,{...finished,serverRevision:1,pendingActions:[]});
 await restarted.start(next,request,variant,'Europe/Minsk',12000);
 await restarted.confirm(id,outcome);
 assert.deepEqual((await restarted.read()).visits,{});
});
test('failed new journal write preserves previous record and replay can finish it',async()=>{
 const {store,files,setFail}=setup();
 await store.start(id,request,variant,'Europe/Minsk',1000);
 await assert.rejects(store.start(id,request,variant,'Europe/Minsk',1000));
 setFail(true);await assert.rejects(store.confirm(id,outcome));
 const restarted=createWalkStore('https://api.test',1,files);
 assert.deepEqual((await restarted.read()).visits,{});
 setFail(false);await restarted.confirm(id,outcome);assert.deepEqual((await restarted.read()).visits,{'7':19});
 await restarted.close();await assert.rejects(restarted.confirm(id,outcome));
});

const action=(suffix,kind,at)=>({id:`00000000-0000-4000-8000-${String(suffix).padStart(12,'0')}`,kind,observed_at:new Date(at).toISOString()});

test('sync acknowledges one action while preserving edits made during the request',async()=>{
 const {store,files}=setup();
 const created=await store.start(id,request,variant,'Europe/Minsk',1000);
 await store.reconcile(created,{...created,serverRevision:1});
 const paused=await store.enqueue(id,action(10,'pause',3000));
 const resumed=await store.enqueue(id,action(11,'resume',9000));
 const finished=await store.enqueue(id,action(12,'finish',11000));
 assert.deepEqual(finished.pendingActions.map(a=>a.revision),[1,2,3]);
 const first=await store.reconcile(paused,{...paused,serverRevision:2,pendingActions:[]},paused.pendingActions[0].id);
 assert.equal(first.status,'finished');
 assert.equal(first.finishedAt,11000);
 assert.equal(first.pausedMs,6000);
 assert.deepEqual(first.pendingActions.map(a=>a.kind),['resume','finish']);
 assert.deepEqual(first.pendingActions.map(a=>a.revision),[2,3]);
 const restarted=createWalkStore('https://api.test',1,files);
 const saved=await restarted.read();
 assert.deepEqual(saved.pendingActions,first.pendingActions);
 await assert.rejects(restarted.reconcile(paused,{...paused,serverRevision:2,pendingActions:[]},paused.pendingActions[0].id));
 const second=await restarted.reconcile(saved,{...resumed,serverRevision:3,pendingActions:[]},saved.pendingActions[0].id);
 assert.equal(second.status,'finished');
 assert.equal(second.pendingActions.length,1);
 const final=await restarted.reconcile(second,{...finished,serverRevision:4,pendingActions:[]},second.pendingActions[0].id);
 assert.equal(final.serverRevision,4);
 assert.deepEqual(final.pendingActions,[]);
 assert.equal(elapsedWalk(final,90000),4000);
 await restarted.start('00000000-0000-4000-8000-000000000002',request,variant,'Europe/Minsk',12000);
});

test('legacy import remains frozen while offline actions and local progress accumulate',async()=>{
 const {store,slots,files}=setup();
 const old=await store.start(id,request,variant,'Europe/Minsk',1000);
 delete old.serverRevision; delete old.pendingActions;
 slots[old.revision%2]=JSON.stringify(old);
 const paused=await store.enqueue(id,action(20,'pause',3000));
 await store.confirm(id,outcome);
 const resumed=await store.enqueue(id,action(21,'resume',9000));
 assert.equal(resumed.serverRevision,0);
 assert.equal(resumed.legacyImport.status,'active');
 assert.deepEqual(resumed.legacyImport.visits,{});
 assert.deepEqual(resumed.visits,{'7':19});
 assert.equal(resumed.legacyImport.pausedMs,0);
 assert.deepEqual(resumed.pendingActions.map(a=>a.revision),[1,2]);
 const restored=await createWalkStore('https://api.test',1,files).read();
 assert.deepEqual(restored.legacyImport,paused.legacyImport);
 const imported=await store.reconcile(old,{...old,serverRevision:1,pendingActions:[]});
 assert.equal(imported.status,'active');
 assert.equal(imported.pausedMs,6000);
 assert.equal(imported.pendingActions.length,2);
});

test('explicit replacement cannot overwrite new local edits and closed stores reject late replies',async()=>{
 const {store}=setup();
 const created=await store.start(id,request,variant,'Europe/Minsk',1000);
 await store.enqueue(id,action(30,'pause',3000));
 await assert.rejects(store.replace(created,{...created,serverRevision:2}));
 assert.equal((await store.read()).status,'paused');
 const current=await store.read();
 await store.close();
 await assert.rejects(store.reconcile(current,{...current,serverRevision:2}));
});

test('old action journals recover original revisions and reject duplicate action IDs',async()=>{
 const {store}=setup();
 const saved=await store.start(id,request,variant,'Europe/Minsk',1000);
 const raw={...saved,serverRevision:5,pendingActions:[action(40,'pause',3000),action(41,'resume',9000)]};
 assert.deepEqual(decodeSavedWalk(JSON.stringify(raw),'https://api.test',1).pendingActions.map(a=>a.revision),[5,6]);
 raw.pendingActions[1]=raw.pendingActions[0];
 assert.throws(()=>decodeSavedWalk(JSON.stringify(raw),'https://api.test',1));
});

test('walk diary retains photo time only on visible visits', async () => {
  const {decodeDiaryWalk} = await import('../src/walks/diaryDecode.ts');
  const visible = {place_id:7, completed:true, visit_id:19, confirmed_at:'2026-11-24T11:10:00Z', photo_id:id};
  const decode = entry => decodeDiaryWalk({id,request,variant,timezone:'Europe/Minsk',status:'active',
    started_at:request.start_at,paused_at:null,paused_ms:0,finished_at:null,revision:1,stops:[entry]}).stops[0];
  assert.deepEqual(decode(visible), visible);
  const shot = {...visible, captured_at:request.start_at};
  assert.deepEqual(decode(shot), shot);
  assert.throws(() => decode({...shot,captured_at:'bad'}));
  assert.throws(() => decode({...shot,visit_id:null,confirmed_at:null,photo_id:null}));
});
