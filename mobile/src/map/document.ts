import { palettes } from '../design/palettes.ts';
import type { PositionFix } from '../location/locate.ts';
import type { MapWalk } from '../walks/geometry.ts';
// Virtual origin for inline HTML; no request is made to this host.
export const MAP_DOCUMENT_ORIGIN = 'https://app.vandrouka.local/';

export function isMapDocumentNavigation(url: string): boolean {
  return url === MAP_DOCUMENT_ORIGIN || url === 'about:blank' || url.startsWith('data:text/html');
}

export const MAP_STYLE_URL = 'mapbox://styles/mpaprotski911/cmvfoqaqv00fl01s60qij53my';

export type MapPlace = { id: number; name: string; lat: number; lon: number; visited?: boolean; pending?: boolean; order?: number; selected?: boolean };
export type MapStage = 'document' | 'library' | 'style' | 'sources';
export type MapMessage = { type: 'progress'; stage: MapStage } | { type: 'ready' } | { type: 'tiles' } | { type: 'tile-status'; rendered: boolean; sourceRequested: boolean; sourceLoaded: boolean } | { type: 'error'; code: 'webgl' | 'load' | 'auth' } | { type: 'select'; id: number } | { type: 'pick'; lat: number; lon: number };

export function getMapboxToken(): string | null {
  const token = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim();
  return token && /^pk\.[A-Za-z0-9._-]+$/.test(token) ? token : null;
}

export function parseMapMessage(raw: string, places: readonly MapPlace[], allowPick = false): MapMessage | null {
  if (raw.length > 1024) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    if (value.type === 'progress' && ['document', 'library', 'style', 'sources'].includes(value.stage)) return { type: 'progress', stage: value.stage };
    if (value.type === 'tile-status' && typeof value.rendered === 'boolean' && typeof value.sourceRequested === 'boolean' && typeof value.sourceLoaded === 'boolean') return { type: 'tile-status', rendered: value.rendered, sourceRequested: value.sourceRequested, sourceLoaded: value.sourceLoaded };
    if (value.type === 'tiles') return { type: 'tiles' };
    if (value.type === 'ready') return { type: 'ready' };
    if (value.type === 'error' && ['webgl', 'load', 'auth'].includes(value.code)) return { type: 'error', code: value.code };
    if (allowPick && value.type === 'pick' && Number.isFinite(value.lat) && Number.isFinite(value.lon) && Math.abs(value.lat) <= 90 && Math.abs(value.lon) <= 180) return { type: 'pick', lat: value.lat, lon: value.lon };
    if (value.type === 'select' && Number.isSafeInteger(value.id) && places.some(place => place.id === value.id)) return { type: 'select', id: value.id };
  } catch { /* Ignore malformed bridge messages. */ }
  return null;
}

function scriptJSON(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function placesScript(places: readonly MapPlace[]): string {
  return `window.setPlaces && window.setPlaces(${scriptJSON(places.map(({ id, name, lat, lon, visited, pending, order, selected }) => ({ id, name, lat, lon, ...(pending?{pending}:{}), ...(typeof visited==='boolean'?{visited}:{}), ...(order === undefined ? {} : { order }), ...(selected === undefined ? {} : { selected }) })))}); true;`;
}

export function userLocationScript(position: PositionFix | null, follow = true, force = false, stale = false): string {
  return `window.setUserLocation && window.setUserLocation(${scriptJSON(position)},${follow},${force},${stale}); true;`;
}

export function walkScript(route: MapWalk | null): string {
  return `window.setWalk && window.setWalk(${scriptJSON(route)}); true;`;
}

export function mapDocument(token: string, dark = false, allowPick = false): string {
  if (!/^pk\.[A-Za-z0-9._-]+$/.test(token)) throw new Error('A public Mapbox token is required');
  const colors = dark ? palettes.dark : palettes.light;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="stylesheet" href="https://api.mapbox.com/mapbox-gl-js/v3.33.0/mapbox-gl.css" media="print" onload="this.media='all'">
<style>html,body,#map{margin:0;width:100%;height:100%;background:${colors.land}} .pin{display:grid;place-items:center;box-sizing:border-box;padding:0;width:44px;height:44px;border:9px solid transparent;background-clip:padding-box!important;border-radius:50%;background:${colors.action};color:${colors.onAction};font-size:15px;font-weight:600;filter:drop-shadow(0 1px 2px #0004);cursor:pointer}</style>
</head><body><div id="map" role="region" aria-label="Места Минска на карте"></div>
<script>
(function(){
  var userMarker=null, lastLocationTimestamp=null;
  var rendered=false, sourceRequested=false, sourceLoaded=false;
  var markerByID=Object.create(null);
  var map, markers=[], ready=false, lastMessage={type:'progress',stage:'document'};
  var startMarker=null, walk=null, walkKey=null;
  window.fitWalk=function(){
    if(!ready || !walk)return;
    var bounds=new mapboxgl.LngLatBounds();bounds.extend([walk.start.lon,walk.start.lat]);
    walk.lines.forEach(function(line){line.forEach(function(point){bounds.extend(point);});});
    markers.forEach(function(marker){bounds.extend(marker.getLngLat());});
    map.fitBounds(bounds,{padding:48,maxZoom:16,duration:500});
  };
  window.setWalk=function(value){
    if(!ready)return;
    walk=value;
    if(startMarker){startMarker.remove();startMarker=null;}
    var data={type:'FeatureCollection',features:[]};
    if(walk){
      data.features=walk.lines.map(function(line){return {type:'Feature',properties:{},geometry:{type:'LineString',coordinates:line}};});
      var button=document.createElement('div');button.className='pin';button.textContent='С';button.style.background='${colors.location}';button.setAttribute('aria-label','Старт прогулки');
      startMarker=new mapboxgl.Marker({element:button}).setLngLat([walk.start.lon,walk.start.lat]).addTo(map);
    }
    if(map.getSource('walk-path'))map.getSource('walk-path').setData(data);
    else map.addSource('walk-path',{type:'geojson',data:data});
    if(!map.getLayer('walk-line'))map.addLayer({id:'walk-line',type:'line',source:'walk-path',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'${colors.location}','line-width':5}});
    var key=walk?JSON.stringify([walk.start,walk.lines,markers.map(function(marker){return marker.getLngLat();})]):null;
    if(walk && key!==walkKey)window.fitWalk();walkKey=key;
  };
  function send(message){if(message.type!=='select' && message.type!=='pick') lastMessage=message;window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(message));}
  window.reportTileStatus=function(){window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({type:'tile-status',rendered:rendered,sourceRequested:sourceRequested,sourceLoaded:sourceLoaded}));};
  window.reportMapStatus=function(){window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(lastMessage));};
  send(lastMessage);
  window.mapFailed=function(){send({type:'error',code:'load'});};
  window.setPlaces=function(places){
    if(!ready || !Array.isArray(places)) return;
    var next=Object.create(null), ordered=[];
    places.forEach(function(place){
      var item=markerByID[place.id];
      if(!item){
        var element=document.createElement('button');element.className='pin';element.type='button';
        element.addEventListener('click',function(event){event.stopPropagation();send({type:'select',id:place.id});});
        item={button:element,marker:new mapboxgl.Marker({element:element}).setLngLat([place.lon,place.lat]).addTo(map),lon:place.lon,lat:place.lat};
      }else if(item.lon!==place.lon || item.lat!==place.lat){
        item.marker.setLngLat([place.lon,place.lat]);item.lon=place.lon;item.lat=place.lat;
      }
      var button=item.button;
      var label=place.name+(place.visited===true?' — посещено':place.visited===false?' — ещё не посещено':'');
      button.textContent=place.pending?'…':place.order!==undefined?String(place.order):place.visited===true?'✓':place.visited===false?'○':'●';
      button.style.outline=place.selected?'4px solid ${colors.location}':'';
      button.style.background=place.pending?'#ad7218':place.visited===false?'${colors.accent}':'';
      button.setAttribute('aria-label',label);button.title=label;
      next[place.id]=item;ordered.push(item.marker);
    });
    Object.keys(markerByID).forEach(function(id){if(!next[id])markerByID[id].marker.remove();});
    markerByID=next;markers=ordered;
  };
  var following=true,userDot=null,motion=null;
  function moveUser(point,stale){
    if(motion!==null){cancelAnimationFrame(motion);motion=null;}
    if(stale || !userDot.fix || typeof requestAnimationFrame!=='function'){
      userMarker.setLngLat(point);return;
    }
    var start=userMarker.getLngLat(),time=performance.now();
    function frame(now){
      var t=Math.min(1,Math.max(0,(now-time)/450));
      userMarker.setLngLat([start.lng+(point[0]-start.lng)*t,start.lat+(point[1]-start.lat)*t]);
      motion=t<1?requestAnimationFrame(frame):null;
    }
    motion=requestAnimationFrame(frame);
  }
  function scaleAccuracy(){
    if(!userDot || !userDot.fix || !map.getZoom)return;
    var fix=userDot.fix;
    var metresPerPixel=78271.52*Math.cos(fix.latitude*Math.PI/180)/Math.pow(2,map.getZoom());
    var radius=Math.min(2048,Math.max(0,(fix.accuracy||0)/metresPerPixel-12));
    userDot.style.boxShadow='0 0 0 '+radius+'px rgba(49,130,220,0.16)';
  }
  window.setUserLocation=function(position,follow,force,stale){
    if(!position){
      if(motion!==null){cancelAnimationFrame(motion);motion=null;}
      if(userMarker)userMarker.remove();
      userMarker=null;userDot=null;lastLocationTimestamp=null;return;
    }
    if(!ready)return;
    var point=[position.longitude,position.latitude];
    if(!userMarker){
      userDot=document.createElement('div');
      userDot.style.cssText='width:18px;height:18px;border:3px solid white;border-radius:50%;pointer-events:none';
      userMarker=new mapboxgl.Marker({element:userDot}).setLngLat(point).addTo(map);
    }else moveUser(point,stale);
    userDot.style.background=stale?'#838890':'#2477E8';
    userDot.setAttribute('aria-label',stale?'Последнее известное положение':'Моё положение');
    userDot.fix=stale?null:position;
    if(stale)userDot.style.boxShadow='none';else scaleAccuracy();
    if(force)following=true;
    if(force || (following && follow && position.timestamp!==lastLocationTimestamp)){
      if(force || lastLocationTimestamp===null)map.flyTo({center:point,zoom:15});
      else map.easeTo({center:point,duration:450});
      lastLocationTimestamp=position.timestamp;
    }
  };
  window.startMap=function(){
    send({type:'progress',stage:'library'});
    if(!window.mapboxgl || !mapboxgl.supported()){send({type:'error',code:'webgl'});return;}
    try{
      map=new mapboxgl.Map({container:'map',accessToken:${scriptJSON(token)},style:${scriptJSON(dark ? 'mapbox://styles/mapbox/dark-v11' : MAP_STYLE_URL)},center:[27.5615,53.9023],zoom:12,attributionControl:true});
      send({type:'progress',stage:'style'});
      window.resizeMap=function(){map.resize();};
      if(${allowPick}) map.on('click',function(event){send({type:'pick',lat:event.lngLat.lat,lon:event.lngLat.lng});});
      map.addControl(new mapboxgl.NavigationControl({showCompass:false}),'top-right');
      map.on('render',function(){rendered=true;});
      map.on('sourcedataloading',function(){sourceRequested=true;});
      map.on('sourcedata',function(event){if(event.isSourceLoaded) sourceLoaded=true;});
      map.on('styledata',function(){if(!ready) send({type:'progress',stage:'sources'});});
      map.on('dragstart',function(){following=false;});
      map.on('zoom',scaleAccuracy);
      map.on('style.load',function(){ready=true;map.resize();send({type:'ready'});});
      map.on('load',function(){send({type:'tiles'});});
      map.on('error',function(event){var status=event.error && event.error.status;send({type:'error',code:status===401||status===403?'auth':'load'});});
      map.on('webglcontextlost',function(){send({type:'error',code:'webgl'});});
      window.addEventListener('resize',function(){map.resize();});
      window.addEventListener('pagehide',function(){map.remove();});
    }catch(error){send({type:'error',code:'load'});}
  };
})();
</script>
<script src="https://api.mapbox.com/mapbox-gl-js/v3.33.0/mapbox-gl.js" onload="startMap()" onerror="mapFailed()"></script>
</body></html>`;
}
