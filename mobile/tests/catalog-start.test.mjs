import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiClient,ApiError} from '../src/api/client.ts';
import {initialPlaces,refreshPlaces} from '../src/places/catalog.ts';
import bundled from '../src/places/minsk.json' with {type:'json'};

test('bundled places match the public catalog contract and stay scoped to production',async()=>{
  const api=createApiClient({fetcher:async()=>Response.json({places:bundled})});
  assert.deepEqual(await api.listPlaces('minsk'),bundled);
  assert.ok(bundled.length>0 && bundled.every(place=>place.city==='minsk'));
  assert.equal(new Set(bundled.map(p=>p.id)).size,bundled.length);
  assert.equal(initialPlaces('http://localhost:8080',bundled),undefined);
  assert.equal(initialPlaces('https://vandrouka-api.onrender.com',bundled),bundled);
});
test('cold start retries once and accepts empty server catalog',async()=>{
  const times=[];
  const data=await refreshPlaces(new AbortController().signal,async ms=>{
    times.push(ms);
    if(times.length===1)throw new ApiError('timeout','timeout');
    return [];
  });
  assert.deepEqual(times,[15000,45000]);
  assert.deepEqual(data,[]);
});
test('bounded retries respect blur and permanent errors',async()=>{
  for(const [kind,abort,expected] of [['network',true,1],['invalid_response',false,1],['network',false,2]]){
    const c=new AbortController();
    let calls=0;
    await assert.rejects(refreshPlaces(c.signal,async()=>{
      calls++;
      if(abort)c.abort();
      throw new ApiError(kind,'failed');
    }));
    assert.equal(calls,expected);
  }
});
