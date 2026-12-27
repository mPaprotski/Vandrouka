// Both local renderers run inside a WebView. Merge overlapping screen circles
// until moving a centroid no longer creates a new collision.
export const clusterScript = `
function groupPlaces(data, projectPoint, enabled) {
  if (!enabled || data.length < 2) return data;
  const groups = [];
  for (const place of data) {
    const {x,y} = projectPoint(place);
    let g = {x,y,count:1,place,lat:place.lat,lon:place.lon};
    for (let i=0; i<groups.length;) {
      const other = groups[i];
      if (Math.hypot(g.x-other.x,g.y-other.y) >= 44) { i++; continue; }
      const total = g.count + other.count;
      for (const key of ['x','y','lat','lon'])
        g[key] = (g[key]*g.count + other[key]*other.count)/total;
      g.count = total;
      groups.splice(i,1);
      i = 0;
    }
    groups.push(g);
  }
  return groups.map(g => g.count === 1 ? g.place : {lat:g.lat,lon:g.lon,count:g.count});
}
`;
