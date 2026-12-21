import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { libreMap } from '../src/map/libre.ts';
import { placesScript, walkScript, userLocationScript } from '../src/map/document.ts';

function boot(dark, pick, webgl = true) {
  const page = libreMap(dark, pick);
  assert.match(page, /connect-src 'none'/);
  assert.doesNotMatch(page, /<script\s+src=/i);
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  new vm.Script(scripts[0][1]);
  const events = {}, messages = [], sources = {}, pins = [];
  let style, bounds, center;
  const element = () => ({ style:{}, setAttribute(){}, click(){ this.onclick({stopPropagation(){}}); } });
  class Map {
    constructor(options) {
      if (!webgl) throw Error('no context');
      style = options.style;
      this.touchZoomRotate = { disableRotation(){} };
    }
    on(event, handler) { events[event] = handler; }
    addControl(){}
    fitBounds(b) { bounds = b.points; }
    jumpTo(opts) { center = opts.center; }
    getSource(key) { return { setData(data){ sources[key] = data.features; } }; }
  }
  class Marker {
    constructor({ element }) { this.el=element; }
    setLngLat(p){ this.pos=p; return this; }
    addTo(){ pins.push(this); return this; }
    getElement(){ return this.el; }
    remove(){ pins.splice(pins.indexOf(this),1); }
  }
  class LngLatBounds {
    points = [];
    extend(p) { this.points.push(p); return this; }
  }
  const context = vm.createContext({
    document:{createElement:element, getElementById:element, querySelector:element},
    innerHeight:720, innerWidth:360,
    window:{ addEventListener(){}, ReactNativeWebView:{postMessage:s=>messages.push(JSON.parse(s))},
      maplibregl:{Map,Marker,LngLatBounds,ScaleControl:class {},setWorkerCount(){}} }
  });
  const run = script => vm.runInContext(script,context);
  run(scripts[1][1]);
  if (webgl) events.load();
  return {events,messages,style,sources,pins,run,get bounds(){return bounds;},get center(){return center;}};
}

test('local MapLibre style, separated walking segments, catalog selection and GPS',()=>{
  const m=boot(false,true);
  assert.equal(m.messages.at(-1).type,'tiles');
  assert.equal(m.style.glyphs,undefined);
  assert.equal(m.style.sprite,undefined);
  for(const src of Object.values(m.style.sources)){
    assert.equal(src.type,'geojson');
    assert.equal(src.data.type,'FeatureCollection');
  }
  for(const key of ['water','park']) assert.ok(m.style.sources[key].data.features[0].geometry.coordinates.length);
  assert.ok(m.style.sources.roads.data.features.length>100);
  m.run(placesScript([{id:7,name:'<x>',lat:53.9,lon:27.5,pending:true}]));
  m.pins[0].el.click();
  assert.deepEqual(m.messages.at(-1),{type:'select',id:7});
  const lines=[[[27.5,53.9],[27.51,53.91]],[[27.55,53.92],[27.56,53.93]]];
  m.run(walkScript({start:{lat:53.9,lon:27.5},lines}));
  assert.deepEqual(JSON.parse(JSON.stringify(m.sources.walk.map(f=>f.geometry.coordinates))),lines);
  assert.equal(m.bounds.length,6);
  m.events.click({originalEvent:{target:{closest:()=>null}},lngLat:{lat:53.95,lng:27.54}});
  assert.deepEqual(m.messages.at(-1),{type:'pick',lat:53.95,lon:27.54});
  const fix={latitude:53.9,longitude:27.5,accuracy:30,timestamp:1};
  m.events.dragstart();
  m.run(userLocationScript(fix));
  assert.equal(m.center,undefined);
  assert.equal(m.sources.accuracy.length,1);
  m.run(userLocationScript(fix,true,true,true));
  assert.equal(m.sources.accuracy.length,0);
  assert.deepEqual([...m.center],[27.5,53.9]);
  m.run(walkScript(null));
  assert.equal(m.sources.walk.length,0);
});

test('dark map disables arbitrary picking and signals fallback if WebGL fails',()=>{
  const m=boot(true,false);
  m.events.click({originalEvent:{target:{closest:()=>null}},lngLat:{lat:53.9,lng:27.56}});
  assert.equal(m.messages.at(-1).type,'tiles');
  m.events.webglcontextlost();
  assert.equal(m.messages.at(-1).code,'webgl');
  assert.deepEqual(boot(true,false,false).messages.at(-1),{type:'error',code:'webgl'});
});
