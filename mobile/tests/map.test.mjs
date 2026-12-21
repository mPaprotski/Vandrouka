import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { MAP_DOCUMENT_ORIGIN, isMapDocumentNavigation, parseMapMessage, placesScript, userLocationScript } from '../src/map/document.ts';

const points = [{ id: 9, name: '</script><img onerror=alert(1)>', lon: 27.56, lat: 53.9 }];

test('bridge validates schema, size and membership in catalog', () => {
  assert.deepEqual(parseMapMessage('{"type":"select","id":9}', points), { type: 'select', id: 9 });
  for (const raw of ['bad json', 'null', '{"type":"select","id":10}', '{"type":"select","id":"9"}', '{"type":"open","url":"https://bad"}', 'x'.repeat(1025)]) assert.equal(parseMapMessage(raw, points), null);
  assert.deepEqual(parseMapMessage('{"type":"ready"}', []), { type: 'ready' });
  assert.deepEqual(parseMapMessage('{"type":"error","code":"webgl"}', []), { type: 'error', code: 'webgl' });
  assert.equal(parseMapMessage('{"type":"error","code":"raw private token"}', []), null);
  assert.deepEqual(parseMapMessage('{"type":"progress","stage":"style"}', []), { type: 'progress', stage: 'style' });
  assert.equal(parseMapMessage('{"type":"progress","stage":"private"}', []), null);
});

test('marker data is safe script JSON with no executable HTML', () => {
  const script = placesScript(points);
  assert.ok(!script.includes('</script>'));
  let received;
  vm.runInNewContext(script, { window: { setPlaces: value => { received = value; } } });
  assert.equal(received[0].name, points[0].name);
  assert.deepEqual([received[0].lon, received[0].lat], [27.56, 53.9]);
});

test('virtual HTML origin allowed without permitting navigation to remote pages', () => {
  assert.equal(isMapDocumentNavigation(MAP_DOCUMENT_ORIGIN), true);
  assert.equal(isMapDocumentNavigation('about:blank'), true);
  for (const url of ['https://app.vandrouka.local/other', 'https://app.vandrouka.local.evil/', 'https://api.mapbox.com/', 'javascript:alert(1)', 'file:///tmp/page']) {
    assert.equal(isMapDocumentNavigation(url), false);
  }
});

import {offlineMap} from '../src/map/offline.ts';
test('offline diagram has no external assets, handles GPS and selects a queued stop',()=>{
 const messages=[];
 const canvas={style:{},getContext:()=>new Proxy({},{get:()=>()=>{}}),setPointerCapture(){}};
 const html=offlineMap(false,false);
 assert.ok(!html.includes('https://'));
 const context=vm.createContext({document:{querySelector:()=>canvas},window:{ReactNativeWebView:{postMessage:m=>messages.push(JSON.parse(m))}},devicePixelRatio:1,innerWidth:390,innerHeight:740});
 vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],context);
 vm.runInContext(placesScript([{id:1,lat:53.9,lon:27.56,pending:true}]),context);
 vm.runInContext(userLocationScript({latitude:53.9,longitude:27.56,accuracy:10,timestamp:1}),context);
 canvas.onpointerdown({clientX:195,clientY:370});
 canvas.onpointerup({clientX:195,clientY:370});
 assert.deepEqual(messages.at(-1),{type:'select',id:1});
});

test('both themes bundle Minsk streets without a remote map SDK',()=>{
 for(const dark of [true,false]){
  const html=offlineMap(dark,true);
  assert.match(html,/OpenStreetMap contributors/);
  assert.match(html,/Независимости|Незалежнасці/);
  assert.doesNotMatch(html,/mapbox|https?:|<script src/i);
 }
});
