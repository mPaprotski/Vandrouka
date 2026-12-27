import { palettes } from '../design/palettes.ts';

export const countrySource = {
  type: 'vector',
  tiles: ['belarus://tiles/{z}/{x}/{y}'],
  bounds: [23, 51, 33, 56.3],
  minzoom: 5,
  maxzoom: 12,
};

export const detailSource = {
  ...countrySource,
  tiles: ['belarus://details/{z}/{x}/{y}'],
  minzoom: 13,
  maxzoom: 13,
};

export function countryLayers(dark: boolean) {
  const c = dark ? palettes.dark : palettes.light;
  const layer = (kind: string, type: string, paint: object, layout = {}) => ({
    id: 'by-' + kind, source: 'country', 'source-layer': 'by', type,
    filter: ['==', ['get', 'kind'], kind], paint, layout,
  });
  const line = (kind: string, color: string, width: number, opacity: number | unknown[] = 1) => layer(kind, 'line', {
    'line-color': color,
    'line-opacity': opacity,
    'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 12, width, 18, width * 5],
  }, { 'line-cap': 'round', 'line-join': 'round' });
  const label = (size: number) => ({
    'text-field': ['get', 'name'], 'text-font': ['sans-serif'], 'text-size': size,
  });
  const text = { 'text-color': c.label, 'text-halo-color': c.land, 'text-halo-width': 1.5 };
  const organisation = (kind: string, start: number, size: number) => ({
    ...layer(kind, 'symbol', {
      ...text,
      'text-color': kind === 'landmark' ? c.location : c.label,
      'icon-opacity': ['interpolate', ['linear'], ['zoom'], start, 0, start + 1, 1],
      'text-opacity': ['interpolate', ['linear'], ['zoom'], start, 0, start + 1, 1],
    }, {
      ...label(size),
      'icon-image': ['coalesce', ['get', 'category'], 'service'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.67, 17, 0.87],
      'icon-padding': 6, 'text-optional': true,
      'text-max-width': 10, 'text-padding': 6, 'text-line-height': 1.15,
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1.05,
    }),
    source: 'details', minzoom: start,
  });
  return [
    layer('forest', 'fill', { 'fill-color': c.park }),
    layer('park', 'fill', { 'fill-color': c.park }),
    layer('water', 'fill', { 'fill-color': c.water }),
    line('river', c.water, 2),
    { ...layer('building', 'fill', {
        'fill-color': c.tinted, 'fill-outline-color': c.border,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.25, 0, 14, 0.68, 15, 1],
      }), source: 'details', minzoom: 13.25 },
    line('border', c.accent, 1.5),
    // All local roads are stored in z12 tiles. Interpolate at display zoom even when overzooming.
    line('path', c.minorRoad, 0.42, ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, 0.4, 16, 0.8]),
    line('access', c.minorRoad, 0.65, ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13, 0.16, 14, 0.55, 15, 1]),
    line('minor', c.minorRoad, 0.85, ['interpolate', ['linear'], ['zoom'], 12, 0.55, 13.5, 1]),
    line('regional', c.road, 2),
    line('major', c.accent, 2.5),
    { id: 'by-streets', source: 'country', 'source-layer': 'by', type: 'symbol', minzoom: 13,
      filter: ['in', 'kind', 'major', 'regional', 'minor'],
      layout: { ...label(12), 'symbol-placement': 'line', 'symbol-spacing': 350 }, paint: text },
    { id: 'by-access-names', source: 'country', 'source-layer': 'by', type: 'symbol', minzoom: 15,
      filter: ['in', 'kind', 'access', 'path'],
      layout: { ...label(11), 'symbol-placement': 'line', 'symbol-spacing': 350 }, paint: text },
    { id: 'by-house-numbers', source: 'details', 'source-layer': 'by', type: 'symbol', minzoom: 14.5,
      filter: ['has', 'number'],
      layout: { ...label(11), 'text-field': ['get', 'number'], 'text-padding': 4,
        'text-size': ['interpolate', ['linear'], ['zoom'], 14.5, 10, 17, 13] },
      paint: { ...text, 'text-halo-width': 1,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15, 0.75, 16, 1] } },
    organisation('business', 14, 11),
    organisation('landmark', 13, 12),
    ...['hamlet', 'village', 'town', 'city'].map((kind, i) => layer(kind, 'symbol', text, label(11 + i * 2))),
  ];
}

// MapLibre requests only visible tiles. No network or local file URLs in the WebView.
export const tileProtocol = `
  const pending = new Map();
  let serial = 0;
  window.receiveTile = (id, value) => pending.get(id)?.(value);
  ml.addProtocol('belarus', ({url}, controller) => new Promise((resolve,reject) => {
    const id = ++serial;
    const finish = value => {
      clearTimeout(timer);
      pending.delete(id);
      controller.signal.removeEventListener('abort', abort);
      if (value === null) return reject(new Error('Tile unavailable'));
      try {
        if (Uint8Array.fromBase64) return resolve({data: Uint8Array.fromBase64(value).buffer});
        const raw = atob(value);
        const bytes = new Uint8Array(raw.length);
        for (let i=0; i<raw.length; i++) bytes[i]=raw.charCodeAt(i);
        resolve({data: bytes.buffer});
      } catch (error) { reject(error); }
    };
    const abort = () => finish('');
    const timer = setTimeout(() => finish(null), 30000);
    pending.set(id, finish);
    controller.signal.addEventListener('abort', abort, {once:true});
    send({type:'tile', id, url});
  }));
`;

export function tileRequest(raw: string) {
  if (raw.length > 200) return null;
  try {
    const { type, id, url } = JSON.parse(raw);
    if (type !== 'tile' || !Number.isSafeInteger(id) || id < 1 || typeof url !== 'string') return null;
    const detail = url.match(/^belarus:\/\/details\/13\/(\d{1,4})\/(\d{1,4})$/);
    if (detail) {
      const [, x, y] = detail.map(Number);
      return x < 8192 && y < 8192 ? { id, z: 13, x, y } : null;
    }
    const match = /^belarus:\/\/tiles\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})$/.exec(url);
    if (!match) return null;
    const [, z, x, y] = match.map(Number);
    return z >= 5 && z <= 12 && x < 2 ** z && y < 2 ** z ? { id, z, x, y } : null;
  } catch { return null; }
}
