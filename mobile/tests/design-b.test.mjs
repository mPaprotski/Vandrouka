import test from 'node:test';
import assert from 'node:assert/strict';
import { palettes } from '../src/design/palettes.ts';
import { mapDocument } from '../src/map/document.ts';

function luminance(hex) {
  const values = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

for (const [mode, colors] of Object.entries(palettes)) {
  test(mode + ' journal text and actions remain legible on their surfaces', () => {
    for (const [fg, bg] of [['primary','background'], ['secondary','surface'], ['secondary','background'],
      ['error','surface'], ['onAction','action'], ['onAction','pressed'], ['onAction','location']]) {
      const pair = [luminance(colors[fg]), luminance(colors[bg])];
      assert.ok((Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05) >= 4.5, fg + ' on ' + bg);
    }
  });
  test(mode + ' map and app use the same marker colors', () => {
    const html = mapDocument('pk.test', mode === 'dark');
    for (const color of [colors.land, colors.location, colors.action, colors.onAction, colors.accent]) {
      assert.ok(html.includes(color));
    }
  });
}
