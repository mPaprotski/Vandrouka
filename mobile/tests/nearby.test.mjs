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
