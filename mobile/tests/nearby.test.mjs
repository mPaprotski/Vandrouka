import {test} from 'node:test';
import assert from 'node:assert/strict';
import {candidateStage,createNearbyController} from '../src/visits/nearby.ts';
const candidates=[{id:1,name:'Near',distance_m:100},{id:2,name:'Far',distance_m:150}];
function fixture(options={}){
 let saved=null,confirms=0,uploads=0,result;
 const attempt={id:'capture',status:'draft',candidates,photo_id:'photo',photo_ready:false,selected_place_id:null,expires_at:new Date(Date.now()+900000).toISOString()};
 const d={storage:{read:async()=>saved,write:async v=>{saved=v;}},key:()=>attempt.id,locate:async()=>({lat:0,lon:0,accuracy_m:30,observed_at:new Date().toISOString()}),create:async()=>attempt,get:async()=>{if(result)return {...attempt,status:'confirmed',outcome:result};return attempt;},upload:async()=>{uploads++;attempt.photo_ready=true;return attempt;},confirm:async(id,place)=>{confirms++;result={visit:{id:1,place_id:place,photo_id:'photo',status:'confirmed'},xp_awarded:100};return result;},cancel:async()=>{},removeLocal:async()=>{},...options};
 return {d,attempt,flow:createNearbyController(d),stats:()=>({saved,confirms,uploads})};
}
const photo={uri:'file://cache/photo.jpg',width:100,height:100,size:100};
test('radius stages include exact boundaries and show one candidate',()=>{
 assert.deepEqual(candidateStage(candidates).candidates,[candidates[0]]);assert.equal(candidateStage([candidates[0]]).expanded,false);
 assert.equal(candidateStage([candidates[1]]).expanded,true);assert.equal(candidateStage([]).candidates.length,0);
});
test('capture automatically sends photo, requires selection, expands then asks to retake',async()=>{
 const {flow,stats}=fixture();await flow.restore();await flow.capture(async()=>photo);
 assert.equal(flow.getSnapshot().status,'choosing');assert.equal(stats().uploads,1);assert.equal(stats().confirms,0);
 flow.reject();assert.equal(flow.getSnapshot().expanded,true);flow.reject();assert.equal(flow.getSnapshot().status,'empty');await flow.reset();assert.equal(flow.getSnapshot().status,'camera');assert.equal(stats().saved,null);
});
test('a single candidate still requires explicit confirmation',async()=>{
 const f=fixture();f.attempt.candidates=[candidates[0]];await f.flow.restore();await f.flow.capture(async()=>photo);assert.equal(f.flow.getSnapshot().status,'choosing');assert.equal(f.stats().confirms,0);await f.flow.confirm(1);assert.equal(f.flow.getSnapshot().status,'confirmed');assert.equal(f.stats().saved,null);
});
test('lost confirmation response restores the same attempt without another reward request',async()=>{
 const f=fixture();let sent=0;const actual=f.d.confirm;f.d.confirm=async(...args)=>{sent++;await actual(...args);throw Error('network lost');};await f.flow.restore();await f.flow.capture(async()=>photo);await f.flow.confirm(2);
 assert.equal(f.flow.getSnapshot().status,'error');assert.equal(f.flow.getSnapshot().locked,true);assert.equal(await f.flow.reset(),false);
 const restored=createNearbyController(f.d);await restored.restore();assert.equal(restored.getSnapshot().status,'confirmed');assert.equal(sent,1);assert.equal(f.stats().saved,null);
});
test('empty candidates bypass selection and offer another shot',async()=>{const f=fixture();f.attempt.candidates=[];await f.flow.restore();await f.flow.capture(async()=>photo);assert.equal(f.flow.getSnapshot().status,'empty');});
test('storage failure prevents all network operations',async()=>{
 const f=fixture({storage:{read:async()=>null,write:async()=>{throw Error('storage');}}});await f.flow.restore();await f.flow.capture(async()=>photo);assert.equal(f.stats().uploads,0);assert.equal(f.stats().confirms,0);
});
test('unreadable saved attempt cannot be overwritten by a new shot',async()=>{
 let readable=false,saved=null;const f=fixture({storage:{read:async()=>{if(!readable)throw Error('locked storage');return saved;},write:async v=>{saved=v;}}});
 await f.flow.restore();assert.equal(f.flow.getSnapshot().status,'error');assert.equal(await f.flow.reset(),false);
 await f.flow.capture(async()=>photo);assert.equal(saved,null);readable=true;await f.flow.retry();assert.equal(f.flow.getSnapshot().status,'camera');
});
test('retake works when creation never reached the server',async()=>{
 const missing=()=>Object.assign(Error('missing'),{status:404});const f=fixture({get:async()=>{throw missing();},create:async()=>{throw Error('offline');},cancel:async()=>{throw missing();}});
 await f.flow.restore();await f.flow.capture(async()=>photo);assert.equal(f.flow.getSnapshot().status,'error');assert.equal(await f.flow.reset(),true);assert.equal(f.stats().saved,null);
});
test('a pending local confirmation write blocks retake and duplicate actions',async()=>{
 const f=fixture();await f.flow.restore();await f.flow.capture(async()=>photo);let finish;const actual=f.d.storage.write;
 f.d.storage.write=async v=>{if(v?.selected!==undefined)await new Promise(resolve=>{finish=resolve;});await actual(v);};
 const confirmation=f.flow.confirm(1);assert.equal(await f.flow.reset(),false);await f.flow.confirm(2);
 const write=f.d.storage.write;f.d.storage.write=actual;finish();await confirmation;assert.equal(f.flow.getSnapshot().status,'confirmed');assert.equal(f.stats().confirms,1);
});
test('restoring an expired selection unlocks retake without creating another visit',async()=>{
 const f=fixture();await f.flow.restore();await f.flow.capture(async()=>photo);
 f.attempt.expires_at=new Date(Date.now()-1000).toISOString();await f.flow.confirm(1);
 assert.equal(f.flow.getSnapshot().status,'empty');assert.equal(f.stats().saved,null);assert.equal(f.stats().confirms,0);assert.equal(await f.flow.reset(),true);
});
test('mismatched recovery response never erases a durable request',async()=>{
 const f=fixture();await f.flow.restore();await f.flow.capture(async()=>photo);
 f.d.get=async()=>({...f.attempt,id:'another-capture'});await f.flow.confirm(1);
 assert.equal(f.flow.getSnapshot().status,'error');assert.equal(f.flow.getSnapshot().locked,true);assert.ok(f.stats().saved);assert.equal(f.stats().confirms,0);
});
test('double retake shares one cancellation and cannot erase a later capture',async()=>{
 let finish,cancelled=0;const f=fixture({cancel:async()=>{cancelled++;await new Promise(resolve=>{finish=resolve;});}});
 await f.flow.restore();await f.flow.capture(async()=>photo);
 const first=f.flow.reset();const second=f.flow.reset();assert.equal(cancelled,1);assert.equal(await second,false);finish();assert.equal(await first,true);assert.equal(f.flow.getSnapshot().status,'camera');
});

test('a failed local album link is retried using the confirmed capture after restart', async () => {
 const linked = [];
 const f = fixture({settle: async (...args) => { linked.push(args); if (linked.length === 1) throw Error('disk busy'); }});
 await f.flow.restore();
 await f.flow.capture(async () => photo);
 await f.flow.confirm(1);
 assert.equal(f.flow.getSnapshot().status, 'error');
 assert.ok(f.stats().saved);
 const restarted = createNearbyController(f.d);
 await restarted.restore();
 assert.equal(restarted.getSnapshot().status, 'confirmed');
 assert.equal(f.stats().confirms, 1);
 assert.equal(linked[1][0], photo.uri);
 assert.equal(linked[1][2], 'Near');
 assert.equal(f.stats().saved, null);
});
