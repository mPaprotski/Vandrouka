import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { libreMap } from '../src/map/libre.ts';
import { placesScript, walkScript, userLocationScript } from '../src/map/document.ts';

function boot(dark, pick, webgl = true, country = false, deferLoad = false) {
  const page = libreMap(dark, pick, country);
  assert.match(page, /connect-src 'none'/);
  assert.doesNotMatch(page, /<script\s+src=/i);
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  new vm.Script(scripts[0][1]);
  const events = {}, messages = [], sources = {}, pins = [];
  let style, bounds, center;
  const images = new Set();
  const canvas = { getContext: () => ({
    scale(){}, clearRect(){}, beginPath(){}, arc(){}, fill(){}, stroke(){}, getImageData(){return {};},
  }) };
  const element = () => ({ style:{}, setAttribute(){}, click(){ this.onclick({stopPropagation(){}}); } });
  class Map {
    constructor(options) {
      if (!webgl) throw Error('no context');
      style = options.style;
      this.touchZoomRotate = { disableRotation(){} };
    }
    on(event, handler) { events[event] = handler; }
    isSourceLoaded(name){ return name==='country'; }
    addControl(){}
    hasImage(key){ return images.has(key); }
    addImage(key){ assert.ok(!images.has(key)); images.add(key); }
    getZoom(){ return 12; }
    project([lon,lat]){ return {x:lon*1000,y:lat*1000}; }
    easeTo(opts){ center=opts.center; }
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
    Path2D: class {},
    document:{createElement:tag=>tag==='canvas'?canvas:element(), getElementById:element, querySelector:element},
    innerHeight:720, innerWidth:360,
    window:{ addEventListener(){}, ReactNativeWebView:{postMessage:s=>messages.push(JSON.parse(s))},
      maplibregl:{addProtocol(){},Map,Marker,LngLatBounds,ScaleControl:class {},setWorkerCount(){}} }
  });
  const run = script => vm.runInContext(script,context);
  run(scripts[1][1]);
  if (webgl) {
    events['style.load']?.();
    if (!deferLoad) events.load();
  }
  return {events,messages,style,sources,pins,run,images,get bounds(){return bounds;},get center(){return center;}};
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

test('country style accepts application overlays before offline rendering finishes', () => {
  const m = boot(false, false, true, true);
  assert.deepEqual(m.messages.slice(-2).map(event => event.type), ['ready', 'tiles']);
  assert.equal(m.style.sources.country.type, 'vector');
});

test('nearby stops expand together without selecting a place, distant stops remain clickable',()=>{
  const m=boot(false,false,true,true);
  m.run(placesScript([
    {id:1,lat:53.9,lon:27.5,order:1},
    {id:2,lat:53.9,lon:27.51,order:2},
    {id:3,lat:53.9,lon:27.65,order:3},
  ]));
  assert.equal(m.pins.length,2);
  assert.equal(m.pins[0].el.textContent,2);
  m.pins[0].el.click();
  assert.ok(Math.abs(m.center[0]-27.505)<1e-8);
  assert.equal(m.messages.at(-1).type,'tiles');
  m.pins[1].el.click();
  assert.deepEqual(m.messages.at(-1),{type:'select',id:3});
  m.run('window.maplibregl.Map.prototype.getZoom=()=>18');
  m.events.zoomend();
  assert.equal(m.pins.at(-3).el.textContent,1);
  m.pins.at(-2).el.click();
  assert.deepEqual(m.messages.at(-1),{type:'select',id:2});
});

test('offline readiness waits for a painted country source, independently of GPS and route', () => {
  const {events,messages}=boot(false,false,true,true,true);
  events.sourcedata({sourceId:'accuracy',tile:{state:'loaded'}});
  events.render();
  assert.equal(messages.at(-1).type,'ready');
  events.sourcedata({sourceId:'country',tile:{state:'loaded'}});
  assert.equal(messages.at(-1).type,'ready');
  events.render();
  assert.equal(messages.at(-1).type,'tiles');
  events.load();
  assert.equal(messages.filter(m=>m.type==='tiles').length,1);
});

test('shared zoom buttons move the offline map one level and areas stay below roads', () => {
  for (const dark of [true, false]) {
    const m = boot(dark, false, true, true);
    m.run('window.maplibregl.Map.prototype.zoomTo = value => { window.currentZoom = value; }');
    assert.equal(m.run('window.zoomBy(1); window.currentZoom'), 13);
    assert.equal(m.run('window.zoomBy(-1); window.currentZoom'), 11);
    const layers = m.style.layers.map(layer => layer.id);
    for (const id of ['by-forest', 'by-park', 'by-water']) {
      assert.ok(layers.includes(id));
      assert.ok(layers.indexOf(id) < layers.indexOf('by-minor'));
    }
    assert.ok(layers.indexOf('by-forest') < layers.indexOf('by-water'));
  }
});

test('offline buildings fade in below roads and organisations use collision-aware labels', () => {
  for (const dark of [true,false]) {
    const {style} = boot(dark, false, true, true);
    assert.equal(style.sources.details.minzoom, 13);
    assert.equal(style.sources.details.maxzoom, 13);
    const layer = name => style.layers.find(l => l.id === 'by-' + name);
    assert.ok(style.layers.indexOf(layer('building')) < style.layers.indexOf(layer('access')));
    for (const name of ['building', 'landmark', 'business']) {
      const l = layer(name);
      assert.equal(l.source, 'details');
      const opacity = l.paint[name === 'building' ? 'fill-opacity' : 'text-opacity'];
      assert.deepEqual(Array.from(opacity.slice(3,5)), [l.minzoom, 0]);
      assert.equal(opacity.at(-1), 1);
      assert.ok(!l.layout['text-allow-overlap']);
    }
    assert.ok(layer('landmark').minzoom < layer('business').minzoom);
  }
});

test('rotation updates compass without moving the GPS target and north reset keeps zoom', () => {
  const m = boot(false, false, true, true);
  m.run('window.maplibregl.Map.prototype.getBearing = () => -63.2');
  m.events.rotate();
  assert.equal(m.messages.at(-1).type, 'bearing');
  assert.equal(m.messages.at(-1).degrees, -63);
  const count = m.messages.length;
  m.events.rotate();
  assert.equal(m.messages.length, count);
  m.events.rotatestart({originalEvent:{}});
  m.run(userLocationScript({latitude:53.9,longitude:27.5,accuracy:0}, true));
  assert.equal(m.center, undefined);
  m.run(userLocationScript({latitude:53.9,longitude:27.5,accuracy:0}, true, true));
  assert.deepEqual([...m.center], [27.5,53.9]);
  m.run('window.maplibregl.Map.prototype.resetNorth = function(){ window.north = true; }; window.resetNorth()');
  assert.equal(m.run('window.north'), true);
  m.run('window.maplibregl.Map.prototype.getBearing = () => 0');
  m.events.rotate();
  assert.equal(m.messages.at(-1).degrees, 0);
});

test('house numbers and category pictograms are local and follow the zoom in both themes', () => {
  for (const dark of [false, true]) {
    const { images, events, style } = boot(dark, false, true, true);
    events['style.load']();
    assert.deepEqual([...images].sort(), ['auto','culture','education','finance','food','hotel','medical','service','shop','sport']);
    const layer = name => style.layers.find(l => l.id === 'by-' + name);
    const numbers = layer('house-numbers');
    assert.equal(numbers.layout['text-field'][1], 'number');
    assert.ok(numbers.minzoom > layer('building').minzoom);
    for (const kind of ['landmark', 'business']) {
      const org = layer(kind);
      assert.equal(org.layout['icon-image'][1][1], 'category');
      assert.deepEqual(org.paint['icon-opacity'], org.paint['text-opacity']);
    }
  }
});
