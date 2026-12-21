import type { PositionFix } from '../location/locate.ts';
import type { MapWalk } from '../walks/geometry.ts';
// Virtual origin for inline HTML; no request is made to this host.
export const MAP_DOCUMENT_ORIGIN = 'https://app.vandrouka.local/';

export function isMapDocumentNavigation(url: string): boolean {
  return url === MAP_DOCUMENT_ORIGIN || url === 'about:blank' || url.startsWith('data:text/html');
}


export type MapPlace = { id: number; name: string; lat: number; lon: number; visited?: boolean; pending?: boolean; order?: number; selected?: boolean };
export type MapStage = 'document' | 'library' | 'style' | 'sources';
export type MapMessage = { type: 'progress'; stage: MapStage } | { type: 'ready' } | { type: 'tiles' } | { type: 'tile-status'; rendered: boolean; sourceRequested: boolean; sourceLoaded: boolean } | { type: 'error'; code: 'webgl' | 'load' | 'auth' } | { type: 'select'; id: number } | { type: 'pick'; lat: number; lon: number };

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
