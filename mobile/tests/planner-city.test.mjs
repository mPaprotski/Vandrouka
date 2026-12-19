import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlannerCityLoader, minsk} from '../src/places/catalogReads.ts';
import {ApiError} from '../src/api/errors.ts';

const city={slug:'minsk',center_lat:53.91,center_lon:27.5,timezone:'Europe/Minsk'};
const signal=new AbortController().signal;

test('opening the form, immediate submit and later submits share one city request',async()=>{
  let calls=0;
  const pending=Promise.withResolvers();
  const loader=createPlannerCityLoader(({timeoutMs})=>{
    calls++;
    assert.equal(timeoutMs,4000);
    return pending.promise;
  });
  loader.preload();
  loader.preload();
  assert.equal(calls,1);
  const first=loader.get(signal);
  pending.resolve([{slug:'other'},city]);
  assert.equal(await first,city);
  assert.equal(await loader.get(signal),city);
  assert.equal(calls,1);
});

test('expired city refreshes both timezone and coordinates once',async t=>{
  let now=1000,calls=0;
  t.mock.method(Date,'now',()=>now);
  const next={...city,timezone:'UTC',center_lat:53.95};
  const loader=createPlannerCityLoader(async()=>[++calls===1?city:next]);
  loader.preload();
  assert.equal(await loader.get(signal),city);
  now+=300000;
  assert.deepEqual(await Promise.all([loader.get(signal),loader.get(signal)]),[next,next]);
  assert.equal(calls,2);
});

test('transient fallback is not retained and authoritative failures are surfaced',async()=>{
  const results=[new ApiError('network','offline'),[],new ApiError('http','busy',{status:429}),[city]];
  const loader=createPlannerCityLoader(async()=>{
    const result=results.shift();
    if(result instanceof Error)throw result;
    return result;
  });
  loader.preload();
  assert.equal(await loader.get(signal),minsk);
  await assert.rejects(loader.get(signal),/Минск отсутствует/);
  await assert.rejects(loader.get(signal),{status:429});
  assert.equal(await loader.get(signal),city);
});

test('unmount aborts prefetch and late response cannot replace new screen data',async()=>{
  const pending=Promise.withResolvers();
  let first;
  const loader=createPlannerCityLoader(({signal})=>{
    if(first)return Promise.resolve([city]);
    first=signal;
    return pending.promise;
  });
  loader.preload();
  const old=loader.get(signal);
  loader.dispose();
  assert.ok(first.aborted);
  loader.preload();
  pending.resolve([{...city,timezone:'UTC'}]);
  await assert.rejects(old,{kind:'cancelled'});
  await assert.rejects(loader.get(AbortSignal.abort()),{kind:'cancelled'});
  assert.equal(await loader.get(signal),city);
});
