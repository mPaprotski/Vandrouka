import test from 'node:test';
import assert from 'node:assert/strict';
import {saveCapture} from '../src/visits/shutter.ts';

const captured=Date.now();
const fix={latitude:53,longitude:27,accuracy:10,timestamp:captured};
function setup(){
 const events=[];
 const input={captured,key:'key',place:17,
  async take(){events.push('shot');return {uri:'temp',width:200,height:100,size:300,file:{}};},
  async locate(){events.push('gps');return fix;},
  async walk(){return 'walk';},valid:()=>true,
  async archive(){events.push('archive');return 'permanent';},
  async save(item){events.push('queue');input.saved=item;},
  async removeTemp(uri){events.push('remove '+uri);}};
 return {input,events};
}
test('camera and GPS overlap, local queue contains only the durable URI and original proof',async()=>{
 const {input,events}=setup();
 let resolve;
 input.locate=()=>new Promise(r=>{events.push('gps');resolve=r;});
 const result=saveCapture(input,new AbortController());
 await Promise.resolve();
 assert.deepEqual(events,['gps','shot']);
 resolve({...fix,timestamp:captured+12000});
 await result;
 assert.deepEqual(events,['gps','shot','archive','queue','remove temp']);
 assert.equal(input.saved.photo.uri,'permanent');
 assert.equal(input.saved.photo.file,undefined);
 assert.equal(input.saved.walkId,'walk');
 assert.equal(input.saved.captured,new Date(captured).toISOString());
 assert.equal(input.saved.location.observed_at,new Date(captured+12000).toISOString());
});
test('a live GPS fix skips the second watch while a stale one refreshes',async()=>{
 for(const age of [0,8000]){
  const {input,events}=setup();
  input.fix={...fix,timestamp:captured-age};
  await saveCapture(input,new AbortController());
  assert.equal(events.includes('gps'),age>3000);
 }
});
test('invalid GPS or a changed account cannot enqueue a visit',async()=>{
 for(const failure of ['timeout','late','accuracy','logout']){
  const {input,events}=setup();
  if(failure==='logout')input.valid=()=>!events.includes('shot');
  input.locate=async()=>{
    if(failure==='timeout')throw Error('timeout');
    return {...fix,timestamp:captured+(failure==='late'?30001:0),accuracy:failure==='accuracy'?31:10};
  };
  await assert.rejects(saveCapture(input,new AbortController()));
  assert.deepEqual(events,['shot','remove temp']);
 }
});
test('camera failure cancels GPS and archive failure never creates a broken upload',async()=>{
 const {input,events}=setup();
 input.archive=async()=>{throw Error('full');};
 await assert.rejects(saveCapture(input,new AbortController()),/full/);
 assert.equal(events.includes('queue'),false);
 input.take=async()=>{throw Error('camera');};
 input.locate=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('abort'))));
 await assert.rejects(saveCapture(input,new AbortController()),/снимок/);
});
