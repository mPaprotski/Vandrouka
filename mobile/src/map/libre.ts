import { poiIconScript } from './poiIcons.ts';
import { clusterScript } from './clusters.ts';
import { countryLayers, countrySource, detailSource, tileProtocol } from './belarus.ts';
import { palettes } from '../design/palettes.ts';
import { areas } from './areas.ts';
import { streets } from './streets.ts';
import { css, js, license } from './maplibre.generated.ts';

export function libreMap(dark: boolean, allowPick: boolean, country = false) {
  const c = dark ? palettes.dark : palettes.light;
  return `<!doctype html><html lang="ru"><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; worker-src blob:; img-src data: blob:; connect-src 'none'">
<style>${css}
body{margin:0;background:${c.land};font:12px system-ui;color:${c.primary}}
#map{position:absolute;inset:0}
.pin{display:grid;place-items:center;width:26px;height:26px;border:2px solid ${c.surface};border-radius:50%;background:${c.action};color:${c.onAction};font:bold 14px system-ui;box-shadow:0 2px 6px #0004}
.pin.cluster{background:${c.location};width:36px;height:36px}
.pin.selected{width:36px;height:36px;z-index:2}
.pin.visited{background:${c.success}}
.pin.pending{background:${c.accent}}
.pin.start{background:${c.location}}
.pin.gps{width:16px;height:16px;background:${c.location};pointer-events:none;z-index:3}
.pin.stale{background:${c.secondary}}
footer{position:absolute;bottom:2px;right:4px;padding:3px;background:${c.surface};font-size:10px}
.maplibregl-ctrl-scale{background:${c.surface};color:${c.primary};border-color:${c.primary}}
</style></head><body>
<div id="map"></div>
<footer>© OpenStreetMap contributors · ODbL 1.0 · MapLibre</footer>
<pre hidden>${license.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</pre>
<script>${js.replace(/<\/script/gi,'<\\/script')}
</script><script>
(function(){
const send = msg => window.ReactNativeWebView.postMessage(JSON.stringify(msg));
let ready=false,failed=false;
function fail(){
  if(!failed){failed=true;send({type:'error',code:'webgl'})}
}
window.addEventListener('error',fail);
try {
  const ml=window.maplibregl;
  ml.setWorkerCount(${country ? 2 : 1});
  send({type:'progress',stage:'library'});
  const coord=(x,y)=>[27+x/1e5,53+y/1e5];
  const feature=(type,coordinates,properties={})=>({type:'Feature',properties,geometry:{type,coordinates}});
  const source=(features=[])=>({type:'geojson',data:{type:'FeatureCollection',features},maxzoom:16});
${country ? tileProtocol : `  const roads=${streets.replace(/</g,'\\u003c')}.map(([level,name,pts])=>{
    const line=[];
    for(let i=0;i<pts.length;i+=2)line.push(coord(pts[i],pts[i+1]));
    return feature('LineString',line,{level,name});
  });
  const areas=${areas};
  function polygons(kind){
    return feature('MultiPolygon',areas[kind].map(poly=>poly.map(ring=>ring.map(p=>coord(...p)))));
  }
`}
  const lineLayout={'line-cap':'round','line-join':'round'};
  const major=['==',['get','level'],2];
  const map=new ml.Map({
    fadeDuration:0,container:'map',center:[27.5615,53.9045],zoom:11,minZoom:${country ? 5 : 8},maxZoom:19,
    attributionControl:false,renderWorldCopies:false,dragRotate:true,pitchWithRotate:false,touchPitch:false,bearingSnap:7,
    style:{version:8,sources:{${country ? 'country:' + JSON.stringify(countrySource) + ',details:' + JSON.stringify(detailSource) + ',' : `roads:source(roads),water:source([polygons('water')]),
      park:source([polygons('park')]),`}walk:source(),accuracy:source()},
    layers:[
      {id:'land',type:'background',paint:{'background-color':'${c.land}'}},
${country ? JSON.stringify(countryLayers(dark)).slice(1,-1) + ',' : `      {id:'park',type:'fill',source:'park',paint:{'fill-color':'${c.park}'}},
      {id:'water',type:'fill',source:'water',paint:{'fill-color':'${c.water}'}},
      {id:'streets',type:'line',source:'roads',minzoom:11,filter:['==',['get','level'],1],layout:lineLayout,
        paint:{'line-color':'${c.minorRoad}','line-width':['interpolate',['linear'],['zoom'],11,0.65,17,5]}},
      {id:'casing',type:'line',source:'roads',filter:major,layout:lineLayout,
        paint:{'line-color':'${c.border}','line-width':['interpolate',['linear'],['zoom'],9,1,13,4,17,15]}},
      {id:'roads',type:'line',source:'roads',filter:major,layout:lineLayout,
        paint:{'line-color':'${c.road}','line-width':['interpolate',['linear'],['zoom'],9,0.5,13,2.4,17,12]}},
      {id:'labels',type:'symbol',source:'roads',minzoom:12,layout:{
        'symbol-placement':'line','text-field':['get','name'],'text-font':['sans-serif'],
        'text-size':['interpolate',['linear'],['zoom'],12,11,16,15],'symbol-spacing':360},
        paint:{'text-color':'${c.label}','text-halo-color':'${c.land}','text-halo-width':1.5}},
`}      {id:'halo',source:'walk',type:'line',layout:lineLayout,paint:{'line-color':'${c.surface}','line-width':8}},
      {id:'walk',source:'walk',type:'line',layout:lineLayout,paint:{'line-color':'${c.location}','line-width':5}},
      {id:'accuracy',source:'accuracy',type:'fill',paint:{'fill-color':'${c.location}','fill-opacity':0.14}}
    ]}
  });
  send({type:'progress',stage:'style'});
  let lastBearing = 0;
  map.on('rotate', () => {
    const degrees = Math.round(map.getBearing());
    if (degrees !== lastBearing) {
      lastBearing = degrees;
      send({type:'bearing', degrees});
    }
  });
  window.resetNorth = () => map.resetNorth({duration: 300});
  map.addControl(new ml.ScaleControl({unit:'metric',maxWidth:85}),'bottom-left');
  map.on('error',fail);
  map.on('webglcontextlost',fail);
  // The style can accept markers while the GPU is still painting the basemap.
  if(${country})map.on('style.load',()=>{
    ${country ? poiIconScript(dark) : ''}
    if(!failed&&!ready)send({type:'ready'});
  });
  function painted(){
    if(!failed&&!ready){ready=true;send({type:'tiles'})}
  }
  // GPS and route updates can keep the global load event pending.
  if(${country}){
    let received=false;
    map.on('sourcedata',e=>{
      if(e.sourceId==='country' && e.tile && e.tile.state==='loaded')received=true;
    });
    map.on('render',()=>{
      if(!ready && received && map.isSourceLoaded('country'))painted();
    });
  }
  map.on('load',painted);
  window.reportMapStatus=()=>{if(ready&&!failed)send({type:'tiles'})};
  window.resizeMap=()=>map.resize();
  let pins=[],places=[],route,start,gps,follow=true;
  const point=p=>[p.lon,p.lat];
  function pin(pos,kind,text){
    const el=document.createElement('div');
    el.className='pin '+kind;
    el.textContent=text;
    return new ml.Marker({element:el}).setLngLat(pos).addTo(map);
  }
  ${clusterScript}
  function drawPins(){
    const data=groupPlaces(places,p=>map.project(point(p)),map.getZoom()<18);
    pins.forEach(p=>p.remove());
    pins=data.map(p=>{
      const pinStyle=(p.pending?'pending':p.visited?'visited':'')+(p.selected?' selected':'');
      const marker=pin(point(p),p.count?'cluster':pinStyle,p.count || (p.pending?'…':p.order||(p.visited?'✓':'•')));
      const el=marker.getElement();
      el.setAttribute('aria-label',p.count?'Приблизить группу мест: '+p.count:p.name);
      el.setAttribute('role','button');
      el.tabIndex=0;
      el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}};
      el.onclick=e=>{
        e.stopPropagation();
        if(!p.count){send({type:'select',id:p.id});return}
        follow=false;
        map.easeTo({center:point(p),zoom:Math.min(19,map.getZoom()+2),duration:280});
      };
      return marker;
    });
  };
  window.setPlaces=data=>{places=data;drawPins()};
  map.on('zoomend',drawPins);
  window.fitWalk=()=>{
    if(!route)return;
    const bounds=new ml.LngLatBounds().extend(point(route.start));
    route.lines.forEach(line=>line.forEach(p=>bounds.extend(p)));
    places.forEach(p=>bounds.extend(point(p)));
    map.fitBounds(bounds,{padding:{top:Math.min(90,innerHeight*.22),bottom:Math.min(150,innerHeight*.3),
      left:innerWidth*.11,right:innerWidth*.11},maxZoom:16,duration:0});
  };
  window.setWalk=value=>{
    if(!route&&!value)return;
    const first=!route;
    document.querySelector('footer').style.bottom=value?'116px':'2px';
    route=value;
    if(start)start.remove();
    const lines=route?route.lines.filter(line=>line.length>1):[];
    map.getSource('walk').setData(source(lines.map(line=>feature('LineString',line))).data);
    if(route){
      start=pin(point(route.start),'start','С');
      start.getElement().style.pointerEvents='none';
      if(first)window.fitWalk();
    }
  };
  window.setUserLocation=(fix,track,force,stale)=>{
    if(gps)gps.remove();
    const features=[];
    if(force)follow=true;
    if(fix){
      const pos=[fix.longitude,fix.latitude];
      gps=pin(pos,stale?'gps stale':'gps','');
      if(force||(follow&&track))map.jumpTo({center:pos});
      if(!stale&&fix.accuracy>0){
        const ring=[];
        for(let i=0;i<48;i++){
          const a=i*Math.PI/24,r=fix.accuracy/111320;
          ring.push([pos[0]+r*Math.cos(a)/Math.max(.001,Math.cos(pos[1]*Math.PI/180)),pos[1]+r*Math.sin(a)]);
        }
        ring.push(ring[0]);
        features.push(feature('Polygon',[ring]));
      }
    }
    map.getSource('accuracy').setData(source(features).data);
  };
  map.on('rotatestart',e=>{if(e.originalEvent)follow=false});
  map.on('dragstart',()=>{follow=false});
  map.on('click',e=>{
    if(e.originalEvent.target.closest('.pin'))return;
    if(${allowPick})send({type:'pick',lat:e.lngLat.lat,lon:e.lngLat.lng});
  });
  window.zoomBy = delta => map.zoomTo(map.getZoom() + delta, {duration: 200});
} catch {fail()}
})();
</script></body></html>`;
}
