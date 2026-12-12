import {test} from 'node:test';import assert from 'node:assert/strict';
import {createLocationTracker} from '../src/location/tracker.ts';
test('one watcher publishes successive positions and stops on background',async()=>{
 let emit,starts=0,removes=0;const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>true,getForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),watch:async callback=>{starts++;emit=callback;return {remove(){removes++;}};}});
 await tracker.start();await tracker.start();assert.equal(starts,1);
 emit({coords:{latitude:0,longitude:0,accuracy:10},timestamp:Date.now()});assert.equal(tracker.getSnapshot().fix.latitude,0);
 emit({coords:{latitude:1,longitude:0,accuracy:10},timestamp:Date.now()});assert.equal(tracker.getSnapshot().fix.latitude,1);
 tracker.stop();assert.equal(removes,1);assert.equal(tracker.getSnapshot().status,'idle');await tracker.start();assert.equal(starts,2);tracker.stop();
});
test('late watcher is removed after cancellation',async()=>{
 let release,removed=false;const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>true,getForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),watch:()=>new Promise(resolve=>{release=resolve;})});const pending=tracker.start();while(!release)await new Promise(resolve=>setImmediate(resolve));tracker.stop();release({remove(){removed=true;}});await pending;assert.equal(removed,true);assert.equal(tracker.getSnapshot().status,'idle');
});
