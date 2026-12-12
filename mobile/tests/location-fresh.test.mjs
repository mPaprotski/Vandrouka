import test from 'node:test';
import assert from 'node:assert/strict';
import {freshTrackedFix} from '../src/location/fresh.ts';
const fix={latitude:53,longitude:27,accuracy:5,timestamp:100};
function setup(state={status:'success',fix:{...fix,timestamp:0}},start){
 const listeners=new Set();let starts=0,stops=0;
 const tracker={getSnapshot:()=>state,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},stop:()=>{stops++;state={status:'idle'};},start:async()=>{starts++;await start?.();},emit:next=>{state=next;listeners.forEach(fn=>fn());}};
 return {tracker,counts:()=>({starts,stops,listeners:listeners.size})};
}
test('stationary stale fix restarts shared watch and accepts same coordinates with fresh timestamp',async()=>{
 const s=setup();const pending=freshTrackedFix(s.tracker,new AbortController().signal,f=>f.timestamp===100);
 s.tracker.emit({status:'success',fix});assert.deepEqual(await pending,fix);assert.deepEqual(s.counts(),{starts:1,stops:1,listeners:0});
});
test('fresh shared fix avoids restarting the map watch',async()=>{
 const s=setup({status:'success',fix});assert.deepEqual(await freshTrackedFix(s.tracker,new AbortController().signal,()=>true),fix);assert.deepEqual(s.counts(),{starts:0,stops:0,listeners:0});
});
test('timeout also bounds a stalled native watch setup',async()=>{
 const s=setup(undefined,()=>new Promise(()=>{}));await assert.rejects(freshTrackedFix(s.tracker,new AbortController().signal,()=>false,10),/свежая геопозиция/);assert.equal(s.counts().listeners,0);
});
test('aborting photo wait leaves the refreshed map watcher running and ignores late fixes',async()=>{
 const s=setup();const controller=new AbortController();const pending=freshTrackedFix(s.tracker,controller.signal,f=>f.timestamp===100);controller.abort();await assert.rejects(pending,/отменено/);s.tracker.emit({status:'success',fix});assert.deepEqual(s.counts(),{starts:1,stops:1,listeners:0});
});
test('already aborted photo never starts or restarts location',async()=>{
 const s=setup();const controller=new AbortController();controller.abort();await assert.rejects(freshTrackedFix(s.tracker,controller.signal,()=>true),/отменено/);assert.deepEqual(s.counts(),{starts:0,stops:0,listeners:0});
});
