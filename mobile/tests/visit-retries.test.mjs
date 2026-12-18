import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {schema} from '../src/storage/schema.ts';
import {createApiClient,ApiError} from '../src/api/client.ts';
import {delayFor} from '../src/sync/offline.ts';

// Run sender SQL against the production schema. Only device and unrelated walk services are stubs.
const db=new DatabaseSync(':memory:');
db.exec(schema);
globalThis.visitTestDB={
 runAsync:(sql,...args)=>db.prepare(sql).run(...args),
 getAllAsync:(sql,...args)=>db.prepare(sql).all(...args)
};
const stubs={
 '../storage/database':'export const database=async()=>globalThis.visitTestDB,scope=String',
 '../album/archive':'export const linkPhoto=async()=>{}',
 '../storage/history':'export const cacheWalkDetails=async()=>{}',
 '../walks/diary':'export const syncWalk=async()=>{}',
 '../api/photoFile.native':'export const photoFile=()=>new Blob(["jpeg"])',
};
const hooks=registerHooks({resolve(name,context,next){
 if(context.parentURL?.endsWith('/sync/sender.ts')){
   if(stubs[name])return {url:'data:text/javascript,'+encodeURIComponent(stubs[name]),shortCircuit:true};
   if(name==='../api/client'||name==='./offline')return next(name+'.ts',context);
 }
 return next(name,context);
}});
const {persistVisit,drainVisits,jobs}=await import('../src/sync/sender.ts');
hooks.deregister();
const id='00000000-0000-4000-8000-000000000001',photo='00000000-0000-4000-8000-000000000002';
const time='2026-12-18T10:00:00Z';
const item={id,place:7,photo:{uri:'file:///test.jpg',size:4,width:1,height:1},captured:time,
 location:{lat:53,lon:27,accuracy_m:5,observed_at:time}};
const uploaded={id:photo,place_id:7,status:'ready',mime_type:'image/jpeg',size_bytes:999,width:1600,height:1200,created_at:time,ready_at:time};
const confirmed={visit:{id:1,place_id:7,photo_id:photo,status:'confirmed',created_at:time,confirmed_at:time},xp_awarded:100};
const session={getSnapshot:()=>({status:'authenticated',user:{id:1}}),withAccess:fn=>fn('A'.repeat(43))};
const send=(manual=false)=>drainVisits(1,session,manual);
const json=(body,status=201)=>Response.json(body,{status});
test.beforeEach(async t=>{
 db.exec('DELETE FROM sync_queue');
 t.mock.method(Date,'now',()=>100000);
 await persistVisit(1,item);
});
test('timeout during 201 body is retryable, definite client errors are not',async()=>{
 const api=createApiClient({baseUrl:'http://api.test',timeoutMs:20,fetcher:async()=>({
   ok:true,status:201,headers:new Headers(),json:()=>new Promise(()=>{})
 })});
 await assert.rejects(api.confirmVisit(7,id,{photo_id:photo,location:item.location},'A'.repeat(43)),
   e=>e.kind==='timeout'&&e.status===201&&delayFor(e,0)===5000);
 for(const status of [400,403,409,422])assert.equal(delayFor(new ApiError('http','bad',{status}),0),-1);
});
for(const phase of ['upload','confirm'])test('truncated '+phase+' reuses UUID and persisted checkpoint',async t=>{
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   const step=url.endsWith('photo-upload')?'upload':'confirm';
   calls.push([step,init.headers['Idempotency-Key']]);
   if(step===phase&&calls.filter(([s])=>s===step).length===1)return new Response('{',{status:201});
   return json(step==='upload'?uploaded:confirmed);
 });
 await send();
 const [row]=await jobs(1);
 assert.equal(row.retry,105000);
 assert.equal(JSON.parse(row.payload).remote,phase==='confirm'?photo:undefined);
 Date.now.mock.mockImplementation(()=>105000);
 await send();
 assert.deepEqual(calls,['upload',phase,'confirm'].map(step=>[step,id]));
 assert.deepEqual(await jobs(1),[]);
});
test('foreground, reconnect and manual triggers cannot shorten Retry-After',async t=>{
 let count=0;
 t.mock.method(globalThis,'fetch',async()=>++count===1
   ?new Response('{}',{status:429,headers:{'Retry-After':'60'}})
   :json(count===2?uploaded:confirmed));
 await send();
 assert.equal((await jobs(1))[0].retry,160000);
 Date.now.mock.mockImplementation(()=>159999);
 await Promise.all([send(),send(true),send()]);
 assert.equal(count,1);
 Date.now.mock.mockImplementation(()=>160000);
 await Promise.all([send(),send()]);
 assert.equal(count,3);
 assert.deepEqual(await jobs(1),[]);
});
test('persistent malformed success pauses after three responses and allows manual recovery',async t=>{
 let count=0;
 t.mock.method(globalThis,'fetch',async()=>++count<=3?new Response('{',{status:200}):json(count===4?uploaded:confirmed));
 for(const now of [100000,105000,115000,200000]){
   Date.now.mock.mockImplementation(()=>now);
   await send();
 }
 assert.equal(count,3);
 assert.equal((await jobs(1))[0].retry,-2);
 await send(true);
 assert.deepEqual(await jobs(1),[]);
});
test('a confirmed business rejection is final even after a manual sync',async t=>{
 let count=0;
 const rejected={visit:{id:2,place_id:7,photo_id:photo,status:'rejected',created_at:time,rejection_code:'too_far'},
   xp_awarded:0,error:{code:'too_far',message:'Подойдите ближе к месту'}};
 t.mock.method(globalThis,'fetch',async()=>++count===1?json(uploaded):json(rejected,422));
 await send();
 await send(true);
 const [row]=await jobs(1);
 assert.equal(row.retry,-1);
 assert.equal(row.error,rejected.error.message);
 assert.equal(count,2);
});
for(const after of ['300',new Date(400000).toUTCString()]){
 test('respects long server cooldown: '+after,async t=>{
   t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:429,headers:{'Retry-After':after}}));
   await send();
   assert.equal((await jobs(1))[0].retry,400000);
 });
}
test('a successful upload resets the malformed-response counter for confirmation',async t=>{
 let uploads=0,confirmations=0;
 t.mock.method(globalThis,'fetch',async url=>{
   const upload=url.endsWith('photo-upload');
   if((upload?++uploads:++confirmations)<=2)return new Response('{',{status:201});
   return json(upload?uploaded:confirmed);
 });
 for(const now of [100000,105000,115000,135000,175000]){
   Date.now.mock.mockImplementation(()=>now);
   await send();
 }
 assert.equal(uploads,3);
 assert.equal(confirmations,3);
 assert.deepEqual(await jobs(1),[]);
});
