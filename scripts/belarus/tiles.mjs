import fs from 'node:fs';
import readline from 'node:readline';
import {gzipSync} from 'node:zlib';
import geojsonvt from 'geojson-vt';
import pbf from 'vt-pbf';

// Split input into batches to bound the GeoJSON index size. Merge before MVT encoding.
const min = {city:5,town:6,village:10,hamlet:11,major:5,regional:8,minor:12,access:12,path:12,river:7,water:7,park:10,forest:7,border:5};
// Detail tiles live in a second archive so overview tiles never load buildings.
const details = process.argv[4] === '--details';
const maxZoom = details ? 13 : 12;
const tiles = new Map();
let features = [], count = 0;
function flush() {
  const idx = geojsonvt({type:'FeatureCollection',features},
    {indexMaxZoom:maxZoom,indexMaxPoints:0,maxZoom,tolerance:4,buffer:details?16:64});
  for (const {z,x,y} of idx.tileCoords) {
    if (z < (details ? 13 : 5)) continue;
    const rows = idx.getTile(z,x,y).features.filter(f=>details || z>=min[f.tags.kind]);
    if (rows.length) {
      const key = [z,x,y].join('-');
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(Buffer.from(JSON.stringify(rows)));
    }
  }
  features = [];
  count = 0;
}
for await (const row of readline.createInterface({input:fs.createReadStream(process.argv[2])})) {
  const [kind,name,coords,category]=JSON.parse(row);
  const type=typeof coords[0]==='number'?'Point':['water','park','forest','building'].includes(kind)?'Polygon':'LineString';
  const properties = {kind};
  if (name) properties[kind === 'building' || kind === 'address' ? 'number' : 'name'] = name;
  if (category) properties.category = category;
  features.push({type:'Feature',properties,geometry:{type,coordinates:coords}});
  count+=type==='Polygon'?coords.reduce((n,ring)=>n+ring.length,0):coords.length;
  if(count>150000) flush();
}
if(features.length) flush();
const names=[...tiles.keys()].sort();
const header=Buffer.alloc(4+names.length*12);
header.writeUInt32BE(names.length);
const fd=fs.openSync(process.argv[3],'w');
fs.writeSync(fd,header);
let offset=header.length;
for(const [i,name] of names.entries()){
  const [z,x,y]=name.split('-').map(Number);
  const features=tiles.get(name).flatMap(line=>JSON.parse(line));
  const data=gzipSync(pbf.fromGeojsonVt({by:{features}},{version:2}));
  header.writeUInt32BE(z*2**26+x*8192+y,4+i*12);
  header.writeUInt32BE(offset,8+i*12);
  header.writeUInt32BE(data.length,12+i*12);
  fs.writeSync(fd,data);
  offset+=data.length;
  tiles.delete(name);
}
fs.writeSync(fd,header,0,header.length,0);
fs.closeSync(fd);

console.log(names.length,offset);
