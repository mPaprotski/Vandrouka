import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { tileRequest, tileProtocol } from '../src/map/belarus.ts';
import { libreMap } from '../src/map/libre.ts';

test('country map uses a local protocol and limits requests to valid tile coordinates', async () => {
  let load, request;
  const window = {};
  vm.runInNewContext(tileProtocol, {
    ml: { addProtocol: (name, fn) => { assert.equal(name, 'belarus'); load = fn; } },
    send: msg => { request = msg; }, window, clearTimeout, setTimeout, atob,
  });
  const result = load({url:'belarus://tiles/12/2300/1316'}, new AbortController());
  assert.deepEqual(tileRequest(JSON.stringify(request)), {id:1,z:12,x:2300,y:1316});
  window.receiveTile(1, 'AQID');
  assert.deepEqual([...new Uint8Array((await result).data)], [1,2,3]);
  for (const url of ['file:///etc', 'belarus://tiles/13/1/1', 'belarus://tiles/5/32/0', 'belarus://tiles/5/1/1#']) {
    assert.equal(tileRequest(JSON.stringify({...request, url})), null);
  }
  for (const dark of [true,false]) {
    const page = libreMap(dark,true,true);
    assert.match(page,/connect-src 'none'/);
    assert.match(page,/belarus:\/\/tiles/);
    new vm.Script([...page.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1]);
  }
});

test('indexed offline archive covers all six regional capitals at every zoom', () => {
  const file = readFileSync(new URL('../modules/maps/android/src/main/assets/belarus.vtiles',import.meta.url));
  const index = new Map();
  let end = 4 + 12 * file.readUInt32BE();
  for (let i=4; i<4+12*file.readUInt32BE(); i+=12) {
    const start = file.readUInt32BE(i+4);
    assert.equal(start,end);
    end = start + file.readUInt32BE(i+8);
    index.set(file.readUInt32BE(i),file.subarray(start,end));
  }
  assert.equal(end,file.length);
  assert.equal(index.size,file.readUInt32BE());
  for (const [lon,lat] of [[27.56,53.9],[23.69,52.1],[30.2,55.19],[31,52.43],[23.83,53.68],[30.33,53.9]]) {
    for(let z=5;z<=12;z++) {
      const x=Math.floor((lon+180)/360*2**z);
      const y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*2**(z-1));
      const data=index.get(z*2**26+x*8192+y);
      assert.ok(data, [z,x,y].join('/'));
      assert.ok(gunzipSync(data).length>0);
    }
  }
});

test('access roads and paths fade in after residential streets in both themes', async () => {
  const { countryLayers } = await import('../src/map/belarus.ts');
  for (const dark of [true, false]) {
    const layers = countryLayers(dark);
    const get = kind => layers.find(l => l.id === 'by-' + kind);
    const opacity = kind => get(kind).paint['line-opacity'];
    assert.ok(opacity('minor')[4] > 0);
    for (const kind of ['access', 'path']) {
      const curve = opacity(kind);
      assert.deepEqual(curve.slice(0, 3), ['interpolate', ['linear'], ['zoom']]);
      assert.equal(curve[4], 0);
      for (let i = 5; i < curve.length; i += 2) {
        assert.ok(curve[i] > curve[i - 2] && curve[i + 1] > curve[i - 1]);
      }
    }
    assert.ok(opacity('access')[3] > 12 && opacity('path')[3] > opacity('access')[3]);
    assert.equal(get('access-names').minzoom, 15);
  }
});

test('detail tiles are isolated and only requested at z13', () => {
  const request = url => tileRequest(JSON.stringify({type:'tile', id:42, url}));
  assert.deepEqual(request('belarus://details/13/4722/2634'), {id:42,z:13,x:4722,y:2634});
  for (const suffix of ['12/1/1','14/1/1','13/8192/1','13/1/8192','13/1/1#']) {
    assert.equal(request('belarus://details/' + suffix), null);
  }
});
