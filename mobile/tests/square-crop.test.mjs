import test from 'node:test';
import assert from 'node:assert/strict';
import { squareCrop } from '../src/visits/photo.ts';

test('square crop centers portrait, landscape and odd-sized frames', () => {
  for (const [width, height, side, originX, originY] of [
    [1200, 1600, 1200, 0, 200],
    [1601, 1200, 1200, 200, 0],
    [960, 960, 960, 0, 0],
  ]) {
    assert.deepEqual(squareCrop(width, height), { originX, originY, width: side, height: side });
  }
});
