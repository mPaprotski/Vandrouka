import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapMode, mapOwner } from '../src/map/provider.ts';

const online = {
  configured: true, choice: 'yandex', focused: true, connected: true,
  reachable: true, picking: false,
};

test('a configured map still requires an explicit session decision', () => {
  assert.equal(mapMode({...online,choice:'ask'}), 'ask');
  assert.equal(mapMode(online),'yandex');
  assert.equal(mapMode({...online,choice:'offline'}),'offline');
});

test('missing configuration, lost focus, network uncertainty and coordinate picking stay local', () => {
  for (const patch of [
    {configured:false}, {focused:false}, {connected:null}, {connected:false},
    {reachable:null}, {reachable:false}, {picking:true},
  ]) {
    for (const choice of ['ask','offline','yandex']) {
      assert.equal(mapMode({...online,choice,...patch}), 'offline', JSON.stringify(patch));
    }
  }
});

test('guests and different accounts have separate scopes for consent', () => {
  const account = id => mapOwner({status:'authenticated',user:{id}});
  assert.equal(mapOwner({status:'loading'}),null);
  assert.equal(mapOwner({status:'error'}),null);
  assert.equal(mapOwner({status:'authenticated'}),null);
  assert.notEqual(account(1),mapOwner({status:'guest'}));
  assert.notEqual(account(1),account(2));
});

test('only the dedicated Android preview opts into the MapKit native build', () => {
  const {build} = JSON.parse(readFileSync(new URL('../eas.json',import.meta.url)));
  assert.equal(build['preview-mapkit'].extends,'preview');
  assert.deepEqual(Object.keys(build).filter(k=>build[k].env?.VANDROUKA_MAPKIT==='1'),['preview-mapkit']);
  assert.ok(!JSON.stringify(build).includes('EXPO_PUBLIC_YANDEX_MAPKIT_KEY'));
});
