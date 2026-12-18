import assert from 'node:assert/strict';
import test from 'node:test';
import {pendingVisit,replay,delayFor} from '../src/sync/offline.ts';
import {ApiError} from '../src/api/errors.ts';
const now=Date.now();
const photo={uri:'file:///private/abc.jpg',width:100,height:100,size:45,file:{credentials:'never persist a file object'}};
const fix={latitude:53,longitude:27,accuracy:10,timestamp:now};
test('offline submission requires a recent accurate fix and keeps capture time',()=>{
 const item=pendingVisit('uuid',1,photo,now,fix);
 assert.equal(item.captured,new Date(now).toISOString());
 assert.equal(item.photo.file,undefined);
 for(const invalid of [{accuracy:31},{timestamp:now-31000},{accuracy:null}])
   assert.throws(()=>pendingVisit('uuid',1,photo,now,{...fix,...invalid}));
});
test('reconnect after checkpoint retries confirmation without uploading a second photo',async()=>{
 const item=pendingVisit('uuid',1,photo,now,fix);
 let stored,uploads=0;
 const ops={upload:async()=>{uploads++;return 'server-id';},checkpoint:async value=>{stored=JSON.stringify(value);},confirm:async()=>{throw Error('offline');}};
 await assert.rejects(replay(item,ops));
 const input=await replay(JSON.parse(stored),{...ops,confirm:async value=>value});
 assert.equal(uploads,1);
 assert.equal(input.photo_id,'server-id');
 assert.equal(input.location.observed_at,new Date(now).toISOString());
});
test('server backoff is respected and invalid requests stop automatic retries',()=>{
 assert.equal(delayFor(new ApiError('http','limited',{status:429,retryAfterMs:60000}),0),60000);
 assert.equal(delayFor(new ApiError('http','invalid',{status:400}),0),-1);
 assert.equal(delayFor(new ApiError('timeout','timeout'),200),300000);
});

test('pending visit shows the earlier deadline, then distinguishes a possible replay',async()=>{
 const {visitDeadline,pendingVisitNotice}=await import('../src/sync/offline.ts');
 const queued=pendingVisit('uuid',1,photo,now,{...fix,timestamp:now-30000});
 const limit=now+86400000-30000;
 assert.equal(visitDeadline(queued),limit);
 assert.match(pendingVisitNotice(queued,limit),/Ожидает подтверждения/);
 assert.match(pendingVisitNotice(queued,limit+1),/Сверим время/);
 assert.match(pendingVisitNotice({...queued,remote:'ready'},limit+1),/уже принято/);
});
