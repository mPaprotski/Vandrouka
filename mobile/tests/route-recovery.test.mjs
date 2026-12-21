import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createApiClient} from '../src/api/client.ts';
import {createRouteJobs,routeStorage} from '../src/walks/routeJobs.ts';
import {schema,scopeKey} from '../src/storage/schema.ts';

const origin='https://api.test';
const id='a'.repeat(48);
const input={city:'minsk',start:{lat:53.9,lon:27.56},start_at:'2026-12-18T11:00:00Z',
 budget_minutes:90,pace:'normal',categories:[],include_geometry:true};
const result={seed:73,timezone:'Europe/Minsk',variants:[]};
const signal=()=>new AbortController().signal;
const response=(status,body,after)=>Response.json(body,{status,headers:after?{'Retry-After':String(after)}:{}});
const accepted=()=>response(202,{job_id:id});
const deferred=()=>response(202,{job_id:id},1);
const success=()=>response(200,result);

function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(schema);
 let now=10000000;
 const advance=ms=>{now+=ms;};
 t.mock.method(Date,'now',()=>now);
 const calls=[],queue=[];
 const service=createApiClient({baseUrl:origin,fetcher:async(url,options)=>{
   calls.push({url,method:options.method??'GET',at:now});
   return queue.shift()();
 }}).walks;
 function storage(api=origin,account=1){
   return routeStorage(account,async(owner,key)=>{
     const row=db.prepare('SELECT data FROM snapshots WHERE scope=? AND name=?').get(scopeKey(api,owner),key);
     return row && JSON.parse(row.data);
   },async(owner,key,value)=>{
     db.prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?)').run(scopeKey(api,owner),key,JSON.stringify(value),now);
   });
 }
 async function open(store=storage(),sleep=async ms=>advance(ms)){
   const jobs=createRouteJobs(service,store,sleep??undefined);
   await jobs.restore();
   return jobs;
 }
 return {advance,open,storage,queue,calls,db};
}

test('restart after 202 reuses original request and job without another POST',async t=>{
 const {queue,calls,open,storage,advance}=setup(t);
 queue.push(deferred,success);
 const first=await open(storage(),async()=>{throw Error('process stopped');});
 await assert.rejects(first.run(input,signal()),/process stopped/);
 advance(6*60000); // Five minutes after submission does not imply expiry.
 const next=await open();
 assert.equal(next.snapshot().pending.id,id);
 const value=await next.run(null,signal());
 assert.deepEqual(value,{request:{...input,seed:73},result});
 assert.deepEqual(calls.map(c=>c.method),['POST','GET']);
 assert.equal(calls[1].url,origin+'/v1/routes/jobs/'+id);
 assert.deepEqual((await open()).snapshot(),{calculation:value,pending:null});
});

test('202 and 429 honor Retry-After including across an interrupted wait',async t=>{
 const {queue,calls,open,storage,advance}=setup(t);
 queue.push(()=>response(202,{job_id:id},2),()=>response(202,{pending:true},7),()=>response(429,{},60),success);
 const first=await open(storage(),async ms=>{
   if(ms===60000)throw Error('background');
   advance(ms);
 });
 await assert.rejects(first.run(input,signal()),/background/);
 advance(4000);
 await (await open()).run(null,signal());
 assert.deepEqual(calls.map(c=>c.at-calls[0].at),[0,2000,9000,69000]);
});

test('persistent pending stops at the wait budget and can resume',async t=>{
 const {queue,calls,open,advance}=setup(t);
 queue.push(accepted,...Array.from({length:18},()=>()=>response(202,{pending:true})),success);
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='timeout');
 assert.equal(calls.length,19);
 advance(10000);
 await jobs.run(null,signal());
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

test('network loss keeps checkpoint, expired server result removes it and retains previous route',async t=>{
 const {queue,open,calls}=setup(t);
 queue.push(accepted,...Array(3).fill(()=>{throw Error('offline');}),()=>response(404,{}));
 const jobs=await open();
 const last={request:input,result};
 await jobs.select(last);
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='network');
 await assert.rejects((await open()).run(null,signal()),e=>e.status===404);
 assert.deepEqual((await open()).snapshot(),{calculation:last,pending:null});
 await assert.rejects((await open()).run(null,signal()),e=>e.status===404);
 assert.equal(calls.length,5);
});

test('a rejected POST does not start polling or create a fake job',async t=>{
 const {queue,open,calls}=setup(t);
 queue.push(()=>response(429,{},30));
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.retryAfterMs===30000);
 assert.equal((await open()).snapshot().pending,null);
 assert.equal(calls.length,1);
});

test('owner and origin isolation, guest restart and expiry of abandoned jobs',async t=>{
 const {queue,open,storage,advance}=setup(t);
 queue.push(deferred,deferred);
 const stop=async()=>{throw Error('stop');};
 for(const owner of [1,null]){
   await assert.rejects((await open(storage(origin,owner),stop)).run(input,signal()),/stop/);
   assert.equal((await open(storage(origin,owner))).snapshot().pending.id,id);
 }
 for(const store of [storage(origin,2),storage('https://other.test')]){
   assert.equal((await open(store)).snapshot().pending,null);
 }
 advance(1800000);
 assert.equal((await open()).snapshot().pending,null);
 assert.equal((await storage().read()).pending,null);
});

test('explicit cancel interrupts a real timer and prevents recovery',async t=>{
 const {open,queue,calls}=setup(t);
 queue.push(deferred);
 const controller=new AbortController();
 const jobs=await open(undefined,null);
 const started=new Promise(resolve=>jobs.subscribe(()=>{if(jobs.snapshot().pending)resolve();}));
 const work=jobs.run(input,controller.signal);
 await started;
 await new Promise(resolve=>setImmediate(resolve));
 controller.abort();
 await jobs.discard();
 await assert.rejects(work,e=>e.kind==='cancelled');
 assert.equal((await open()).snapshot().pending,null);
 assert.equal(calls.length,1);
});

test('a late response cannot overwrite a newer calculation',async t=>{
 const {open,queue}=setup(t);
 const jobs=await open();
 const started=Promise.withResolvers(), late=Promise.withResolvers();
 queue.push(accepted,()=>{started.resolve();return late.promise;},()=>response(202,{job_id:'b'.repeat(48)}),success);
 const old=jobs.run(input,signal());
 await started.promise;
 const latest=await jobs.run({...input,budget_minutes:45},signal());
 late.resolve(response(200,{...result,seed:9}));
 await assert.rejects(old,e=>e.kind==='cancelled');
 assert.deepEqual((await open()).snapshot().calculation,latest);
});

test('legacy snapshot remains readable, invalid saved job never reaches the API',async t=>{
 const {open,db,storage,calls}=setup(t);
 const last={request:input,result};
 db.prepare('INSERT INTO snapshots VALUES(?,?,?,?)').run(scopeKey(origin,1),'calculation',JSON.stringify(last),Date.now());
 assert.deepEqual((await open()).snapshot().calculation,last);
 await storage().write({calculation:last,pending:{id:'../invalid',request:input,started:Date.now(),nextPoll:Date.now()}});
 const jobs=await open();
 assert.deepEqual(jobs.snapshot(),{calculation:last,pending:null});
 assert.equal(calls.length,0);
});

test('a long cooldown survives the wait limit and repeated resume taps',async t=>{
 const {open,queue,advance,calls}=setup(t);
 queue.push(accepted,()=>response(429,{},300),success);
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='timeout');
 const next=await open();
 await assert.rejects(next.run(null,signal()),e=>e.kind==='timeout');
 assert.equal(calls.length,2);
 advance(300000);
 await next.run(null,signal());
 assert.equal(calls.length,3);
 assert.equal(calls[2].at-calls[1].at,300000);
});

test('an unavailable server and a refused replacement preserve the previous job',async t=>{
 const {open,queue,calls}=setup(t);
 queue.push(accepted,()=>response(503,{}),()=>response(429,{},10),success);
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.status===503);
 await assert.rejects(jobs.run({...input,budget_minutes:45},signal()),e=>e.status===429);
 const next=await open();
 assert.equal((await next.run(null,signal())).request.budget_minutes,90);
 assert.equal(calls[3].url,origin+'/v1/routes/jobs/'+id);
});

test('failed local commit leaves the job recoverable and does not navigate',async t=>{
 const {open,queue,storage,calls}=setup(t);
 const real=storage();
 const jobs=await open({...real,async write(value){
   if(value.calculation)throw Error('no space');
   await real.write(value);
 }});
 queue.push(accepted,success,success);
 let navigated=false;
 await assert.rejects(jobs.run(input,signal(),()=>{navigated=true;}),/сохранить/);
 assert.equal(navigated,false);
 const next=await open();
 await next.run(null,signal(),()=>{navigated=true;});
 assert.equal(navigated,true);
 assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET']);
});

test('abandoning the screen aborts polling but leaves a saved job for later',async t=>{
 const {open,queue,calls}=setup(t);
 queue.push(deferred,success);
 const jobs=await open(undefined,null);
 const controller=new AbortController();
 const started=new Promise(resolve=>jobs.subscribe(()=>{if(jobs.snapshot().pending)resolve();}));
 const work=jobs.run(input,controller.signal);
 await started;
 await new Promise(resolve=>setImmediate(resolve));
 controller.abort();
 await assert.rejects(work,e=>e.kind==='cancelled');
 await (await open()).run(null,signal());
 assert.deepEqual(calls.map(c=>c.method),['POST','GET']);
});

test('a timed out poll resumes the same job without a second POST',async t=>{
 const {open,queue,calls}=setup(t);
 const {ApiError}=await import('../src/api/errors.ts');
 queue.push(accepted,()=>{throw new ApiError('timeout','timeout')},success);
 const jobs=await open();
 assert.equal((await jobs.run(input,signal())).result.seed,73);
 assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET']);
 assert.equal(calls[1].url,calls[2].url);
 assert.ok(calls[2].at-calls[1].at>=1000);
});

test('network failures stop after two retries; manual resume keeps job',async t=>{
 const {open,queue,calls}=setup(t);
 queue.push(accepted,...Array(3).fill(()=>{throw Error('offline')}),success);
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='network');
 assert.equal(calls.length,4);
 assert.equal((await (await open()).run(null,signal())).result.seed,73);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

test('lost acceptance response never retries POST',async t=>{
 const {open,queue,calls}=setup(t);
 queue.push(()=>{throw Error('offline')},accepted);
 const jobs=await open();
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='network');
 assert.equal(calls.length,1);
 assert.equal(jobs.snapshot().pending,null);
});

test('cancellation during timeout backoff prevents further GETs',async t=>{
 const {queue,calls,open,advance}=setup(t);
 const controller=new AbortController();
 queue.push(accepted,()=>{throw Error('offline')},success);
 const jobs=await open(undefined,async ms=>{
   advance(ms);
   if(calls.length===2)controller.abort();
 });
 await assert.rejects(jobs.run(input,controller.signal),e=>e.kind==='cancelled');
 assert.equal(calls.length,2);
 assert.equal((await open()).snapshot().pending.id,id);
});

test('acceptance gets a longer budget and near-expiry polling stays bounded',async()=>{
 const now=Date.now();
 let state={calculation:null,pending:null};
 const service={
  startJob:async(_,o)=>{assert.equal(o.timeoutMs,30000);return {id,retryAfterMs:0}},
  pollJob:async(_,o)=>{assert.equal(o.timeoutMs,10000);return {pending:true,retryAfterMs:200000}}
 };
 const store={read:async()=>state,write:async s=>{state=s}};
 const jobs=createRouteJobs(service,store);
 await assert.rejects(jobs.run(input,signal()),e=>e.kind==='timeout');
 state={...state,pending:{...state.pending,started:now-1795000,nextPoll:now}};
 let polls=0;
 const resumed=createRouteJobs({...service,pollJob:async(_,o)=>{
   polls++;
   assert.ok(o.timeoutMs>0 && o.timeoutMs<=5000);
   return {pending:true,retryAfterMs:6000};
 }},store);
 await resumed.restore();
 await assert.rejects(resumed.run(null,signal()),e=>e.kind==='timeout');
 assert.equal(polls,1);
});

test('held GET delivers the durable result immediately without another poll',async t=>{
 const {open,queue,calls,advance}=setup(t);
 queue.push(accepted,()=>{advance(3000);return response(202,{pending:true},1);},
   ()=>{advance(1700);return success();});
 const waits=[];
 const jobs=await open(undefined,async ms=>{waits.push(ms);advance(ms);});
 let completed=0;
 await jobs.run(input,signal(),()=>{completed++;});
 assert.deepEqual(waits,[1000]);
 assert.equal(calls[1].at,calls[0].at);
 assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET']);
 assert.equal(calls[2].at-calls[1].at,4000);
 assert.equal(completed,1);
 const restored=(await open()).snapshot();
 assert.equal(restored.pending,null);
 assert.equal(restored.calculation.result.seed,73);
});

test('navigation receives the exact published result once, after storage finishes',async()=>{
 let release;
 const writing=new Promise(resolve=>{release=resolve;});
 let began;
 const started=new Promise(resolve=>{began=resolve;});
 const jobs=createRouteJobs({
  startJob:async()=>({id,retryAfterMs:0}),pollJob:async()=>result,
 },{write:async state=>{if(state.calculation){began();await writing;}}});
 const events=[];
 const work=jobs.run(input,signal(),value=>{
  assert.equal(jobs.snapshot().calculation,value);
  assert.equal(jobs.snapshot().pending,null);
  events.push(value);
 });
 await started;
 assert.equal(events.length,0);
 release();
 const saved=await work;
 assert.deepEqual(events,[saved]);
});

test('abort during final write never navigates to an obsolete result',async()=>{
 const controller=new AbortController();
 const jobs=createRouteJobs({
  startJob:async()=>({id,retryAfterMs:0}),pollJob:async()=>result,
 },{write:async state=>{if(state.calculation)controller.abort();}});
 let pushes=0;
 await assert.rejects(jobs.run(input,controller.signal,()=>pushes++),e=>e.kind==='cancelled');
 assert.equal(pushes,0);
});

test('first GET has no timer and starts only after the checkpoint is durable',async t=>{
 const {open,queue,calls,storage}=setup(t);
 const real=storage(),entered=Promise.withResolvers(),release=Promise.withResolvers();
 const jobs=await open({...real,async write(state){
  if(state.pending){entered.resolve();await release.promise;}
  await real.write(state);
 }},async()=>assert.fail('unexpected delay'));
 queue.push(accepted,success);
 const run=jobs.run(input,signal());
 await entered.promise;
 assert.deepEqual(calls.map(c=>c.method),['POST']);
 release.resolve();
 await run;
 assert.deepEqual(calls.map(c=>[c.method,c.at-calls[0].at]),[['POST',0],['GET',0]]);
});

test('abort before immediate GET preserves checkpoint for a single resume',async t=>{
 const {open,queue,calls,storage}=setup(t);
 const real=storage(),controller=new AbortController();
 const jobs=await open({...real,async write(state){
  await real.write(state);
  if(state.pending)controller.abort();
 }});
 queue.push(accepted,success);
 await assert.rejects(jobs.run(input,controller.signal),e=>e.kind==='cancelled');
 assert.equal(calls.length,1);
 await (await open()).run(null,signal());
 assert.deepEqual(calls.map(c=>c.method),['POST','GET']);
 assert.equal(calls[1].at,calls[0].at);
});

test('each new calculation sends a distinct key only on admission', async()=>{
 const headers=[];
 const client=createApiClient({baseUrl:origin,fetcher:async(_,init)=>{
  headers.push(init.headers['Idempotency-Key']);
  return init.method==='POST'?accepted():success();
 }});
 const keys=['1'.repeat(48),'2'.repeat(48)];
 const jobs=createRouteJobs(client.walks,{write:async()=>{}},undefined,async()=>keys.shift());
 await jobs.run(input,signal());
 await jobs.run(input,signal());
 assert.deepEqual(headers,['1'.repeat(48),undefined,'2'.repeat(48),undefined]);
});
