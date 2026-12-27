import { clusterScript } from './clusters.ts';
import {streets} from './streets.ts';
import {palettes} from '../design/palettes.ts';

// Keep this page self-contained. Coordinates use an equirectangular projection
// centred on Minsk, with independent segments for gaps in saved geometry.
export function offlineMap(dark:boolean,allowPick:boolean){
 const c=dark?palettes.dark:palettes.light;
 return `<!doctype html><html lang="ru"><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>footer{position:fixed;bottom:2px;right:4px;font-size:10px;background:${c.surface};padding:3px}body{margin:0;background:${c.land};color:${c.primary};font:14px system-ui}
canvas{touch-action:none;display:block}</style>
</head><body><canvas></canvas><footer>© OpenStreetMap contributors · ODbL 1.0</footer>
<script>
var canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),places=[],route,user,old=false;
var w,h,x=27.56,y=53.9,scale=.04,follow=true,drag=null;
function send(m){window.ReactNativeWebView.postMessage(JSON.stringify(m))}
function project(lon,lat){return [w/2+(lon-x)*65500*scale,h/2+(y-lat)*111200*scale]}
function dot(p,r,color,label){
 ctx.beginPath();ctx.arc(p[0],p[1],r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
 if(label){ctx.fillStyle='${c.onAction}';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 13px system-ui';ctx.fillText(label,p[0],p[1])}
}
// Compute screen-independent bounds once, then skip offscreen ways on every pan.
var roads=${streets.replace(/</g,'\\u003c')}.map(function(row){
 var pts=row[2],left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
 for(var i=0;i<pts.length;i+=2){
  left=Math.min(left,pts[i]);right=Math.max(right,pts[i]);
  top=Math.min(top,pts[i+1]);bottom=Math.max(bottom,pts[i+1])
 }
 return {level:row[0],name:row[1],pts:pts,left:left,right:right,top:top,bottom:bottom}
});
function drawStreets(){
 var cx=(x-27)*1e5,cy=(y-53)*1e5,sx=.655*scale,sy=1.112*scale;
 var dx=w/(2*sx),dy=h/(2*sy),labels=[],seen={};
 ctx.lineCap='round';ctx.lineJoin='round';
 for(var level=scale<.019?2:1;level<=2;level++){
  ctx.beginPath();ctx.strokeStyle=level===1?'${c.minorRoad}':'${c.road}';
  ctx.lineWidth=Math.min(level===1?5:12,(level===1?1:2.5)+scale*10);
  for(var j=0;j<roads.length;j++){
   var r=roads[j];
   if(r.level!==level||r.left>cx+dx||r.right<cx-dx||r.top>cy+dy||r.bottom<cy-dy)continue;
   var pts=r.pts;
   for(var i=0;i<pts.length;i+=2){
    var a=w/2+(pts[i]-cx)*sx,b=h/2-(pts[i+1]-cy)*sy;
    if(i===0)ctx.moveTo(a,b);else ctx.lineTo(a,b)
   }
   if(!r.name||scale<(level===1?.13:.028)||seen[r.name])continue;
   var m=2*Math.floor(pts.length/4),u=w/2+(pts[m]-cx)*sx,v=h/2-(pts[m+1]-cy)*sy;
   if(u<55||u>w-55||v<18||v>h-35)continue;
   if(labels.some(function(l){return Math.abs(l[1]-u)<150&&Math.abs(l[2]-v)<34}))continue;
   seen[r.name]=true;labels.push([r.name,u,v])
  }
  ctx.stroke()
 }
 ctx.font='11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
 ctx.fillStyle='${c.label}';ctx.strokeStyle='${c.land}';ctx.lineWidth=3;
 labels.forEach(function(l){ctx.strokeText(l[0],l[1],l[2],140);ctx.fillText(l[0],l[1],l[2],140)})
}
${clusterScript}
var visiblePlaces=[];
function draw(){
 visiblePlaces=groupPlaces(places,p=>{const [x,y]=project(p.lon,p.lat);return {x,y}},scale<4);
 ctx.clearRect(0,0,w,h);
 var metres=Math.pow(10,Math.floor(Math.log10(150/scale)));
 if(metres*scale<40)metres*=5;
 var gap=metres*scale;
 ctx.strokeStyle='${c.border}';ctx.lineWidth=1;ctx.beginPath();
 for(var i=(w/2-x*65500*scale)%gap;i<w;i+=gap){ctx.moveTo(i,0);ctx.lineTo(i,h)}
 for(var j=(h/2+y*111200*scale)%gap;j<h;j+=gap){ctx.moveTo(0,j);ctx.lineTo(w,j)}
 ctx.stroke();drawStreets();
 if(route){
   ctx.strokeStyle='${c.location}';ctx.lineWidth=4;
   route.lines.forEach(function(line){ctx.beginPath();line.forEach(function(p,i){var a=project(p[0],p[1]);if(i)ctx.lineTo(a[0],a[1]);else ctx.moveTo(a[0],a[1])});ctx.stroke()});
   dot(project(route.start.lon,route.start.lat),13,'${c.location}','С')
 }
 visiblePlaces.forEach(function(p){if(p.count){dot(project(p.lon,p.lat),19,"${c.location}",p.count);return}dot(project(p.lon,p.lat),p.selected?17:12,p.pending?'${c.accent}':p.visited?'${c.success}':'${c.action}',p.pending?'…':p.order|| (p.visited?'✓':'•'))});
 if(user){var p=project(user.longitude,user.latitude);if(!old&&user.accuracy)dot(p,user.accuracy*scale,'${c.location}27');dot(p,11,'${c.surface}');dot(p,8,old?'${c.secondary}':'${c.location}')}
 ctx.fillStyle='${c.primary}';ctx.font='12px system-ui';ctx.textAlign='left';ctx.fillText('Сетка '+(metres>=1000?metres/1000+' км':metres+' м'),12,h-13)
}
window.zoomBy = delta => zoom(2 ** delta);
function zoom(f){scale=Math.max(.0005,Math.min(5,scale*f));draw()}
window.fitWalk=function(){
 if(!route)return;
 var left=route.start.lon,right=left,top=route.start.lat,bottom=top;
 function include(lon,lat){left=Math.min(left,lon);right=Math.max(right,lon);top=Math.max(top,lat);bottom=Math.min(bottom,lat)}
 places.forEach(function(p){include(p.lon,p.lat)});
 route.lines.forEach(function(line){line.forEach(function(p){include(p[0],p[1])})});
 x=(left+right)/2;y=(top+bottom)/2;scale=Math.max(.0005,Math.min(1,(w-90)/Math.max(1,(right-left)*65500),(h-240)/Math.max(1,(top-bottom)*111200)));draw()
};
window.setWalk=function(value){var first=!route;route=value;if(first)window.fitWalk();draw()};
window.setPlaces=function(data){places=data;draw()};
window.setUserLocation=function(value,track,force,stale){
 user=value;old=stale;
 if(force)follow=true;
 if(user&&(force||follow&&track)){x=user.longitude;y=user.latitude}
 draw()
};
window.resizeMap=function(){w=innerWidth;h=innerHeight;var ratio=devicePixelRatio||1;canvas.width=w*ratio;canvas.height=h*ratio;canvas.style.width=w+'px';canvas.style.height=h+'px';ctx.scale(ratio,ratio);draw()};
canvas.onpointerdown=function(e){drag={a:e.clientX,b:e.clientY,x:x,y:y};canvas.setPointerCapture(e.pointerId)};
canvas.onpointermove=function(e){if(!drag)return;follow=false;x=drag.x-(e.clientX-drag.a)/(scale*65500);y=drag.y+(e.clientY-drag.b)/(scale*111200);draw()};
canvas.onpointerup=function(e){
 if(!drag)return;var tap=Math.hypot(e.clientX-drag.a,e.clientY-drag.b)<7;drag=null;if(!tap)return;
 var hit=null,best=22;
 visiblePlaces.forEach(function(p){var a=project(p.lon,p.lat),d=Math.hypot(a[0]-e.clientX,a[1]-e.clientY);if(d<best){best=d;hit=p}});
 if(hit&&hit.count){follow=false;x=hit.lon;y=hit.lat;zoom(4)}
 else if(hit)send({type:'select',id:hit.id});
 else if(${allowPick})send({type:'pick',lon:x+(e.clientX-w/2)/(65500*scale),lat:y-(e.clientY-h/2)/(111200*scale)})
};
window.reportMapStatus=function(){send({type:'tiles'})};
window.onresize=window.resizeMap;window.resizeMap();window.reportMapStatus();
</script></body></html>`;
}
