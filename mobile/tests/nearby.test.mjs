import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceTo, nearbyPlaces } from '../src/places/nearby.ts';
const fix = { latitude: 53.9, longitude: 27.56, accuracy: 10, timestamp: Date.now() };
test('nearby selection measures metres, excludes outside 100m, and sorts without changing catalog', () => {
  const places = [{ id: 1, lat: 53.902, lon: 27.56 }, { id: 2, lat: 53.9007, lon: 27.56 }, { id: 3, lat: 53.9, lon: 27.56 }, { id: 4, lat: NaN, lon: 27.56 }];
  assert.deepEqual(nearbyPlaces(places, fix).map(x => x.place.id), [3, 2]);
  assert.deepEqual(places.map(x => x.id), [1, 2, 3, 4]);
  assert.ok(Math.abs(distanceTo(fix, places[0]) - 222.39) < 1);
});
test('distance crosses date line using shortest arc', () => {
  assert.ok(distanceTo({ latitude: 0, longitude: 179.9999 }, { lat: 0, lon: -179.9999 }) < 23);
});
