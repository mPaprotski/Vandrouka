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
test('concurrent consumers share one native subscription',async()=>{
 let starts=0;const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>true,getForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),watch:async()=>{starts++;return {remove(){}};}});
 await Promise.all([tracker.start(),tracker.start(true),tracker.start()]);assert.equal(starts,1);tracker.stop();
});
test('an error during native watch setup removes the late subscription',async()=>{
 let removed=false;const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>true,getForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),watch:async(_,error)=>{error();return {remove(){removed=true;}};}});
 await tracker.start();assert.equal(tracker.getSnapshot().status,'error');assert.equal(removed,true);tracker.stop();
});
test('denied permission and disabled services produce actionable errors without a watcher',async()=>{
 let watched=0,asked=0;let enabled=false,granted=false;
 const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>enabled,getForegroundPermissionsAsync:async()=>({granted,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>{asked++;return {granted,canAskAgain:true};},watch:async()=>{watched++;return {remove(){}};}});
 await tracker.start(true);assert.equal(tracker.getSnapshot().status,'error');assert.equal(asked,0);assert.equal(watched,0);
 enabled=true;await tracker.start();assert.equal(asked,0);assert.equal(tracker.getSnapshot().status,'error');
 await tracker.start(true);assert.equal(asked,1);assert.equal(watched,0);
 granted=true;await tracker.start(true);assert.equal(watched,1);tracker.stop();
});
test('a stale callback cannot restore a position after leaving the foreground',async()=>{
 let emit;const tracker=createLocationTracker({hasServicesEnabledAsync:async()=>true,getForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),requestForegroundPermissionsAsync:async()=>({granted:true,canAskAgain:true}),watch:async callback=>{emit=callback;return {remove(){}};}});
 await tracker.start();tracker.stop();emit({coords:{latitude:1,longitude:1,accuracy:10},timestamp:Date.now()});assert.equal(tracker.getSnapshot().status,'idle');
});
