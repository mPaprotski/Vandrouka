import type { PositionFix } from '../location/locate.ts';
export function distanceTo(fix: Pick<PositionFix, 'latitude' | 'longitude'>, place: { lat: number; lon: number }): number {
  const rad = Math.PI / 180, dLat = (place.lat - fix.latitude) * rad, dLon = (place.lon - fix.longitude) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(fix.latitude * rad) * Math.cos(place.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
export function nearbyPlaces<T extends { lat: number; lon: number }>(places: readonly T[], fix: PositionFix, radius = 100) {
  return places.map(place => ({ place, distance: distanceTo(fix, place) })).filter(item => Number.isFinite(item.distance) && item.distance <= radius).sort((a, b) => a.distance - b.distance);
}
