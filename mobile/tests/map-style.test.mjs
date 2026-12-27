import test from 'node:test';
import assert from 'node:assert/strict';
import { countryLayers } from '../src/map/belarus.ts';
import { mapKitStyles } from '../src/map/mapStyle.ts';
import { libreMap } from '../src/map/libre.ts';

for (const mode of ['light', 'dark']) {
  test('MapKit and MapLibre share the ' + mode + ' palette', () => {
    const dark = mode === 'dark';
    const { colors, style } = mapKitStyles[mode];
    const layers = countryLayers(dark);
    for (const [kind, tag, property] of [
      ['park', 'park', 'fill-color'], ['water', 'water', 'fill-color'],
      ['major', 'road_1', 'line-color'], ['regional', 'road', 'line-color'],
      ['minor', 'road_minor', 'line-color'],
    ]) {
      const rule = style.findLast(r => r.stylers.color && r.tags?.any.includes(tag) && ['geometry', 'geometry.fill'].includes(r.elements));
      assert.equal(rule.stylers.color, layers.find(l => l.id === 'by-' + kind).paint[property]);
    }
    for (const tag of ['locality', 'district', 'residential']) {
      const area = style.find(r => r.types === 'polygon' && r.tags?.any.includes(tag));
      assert.equal(area.stylers.color, colors.land);
    }
    for (const tag of ['district', 'poi', 'road', 'transit', 'transit_stop']) {
      const label = style.find(r => r.elements === 'label' && r.tags?.any.includes(tag));
      assert.equal(label.stylers.visibility, 'off');
      assert.deepEqual(label.stylers.zoom, tag.startsWith('transit') ? undefined : [0, 13]);
    }
    const street = style.find(r => r.elements === 'label.text' && r.tags?.any.includes('road'));
    assert.equal(street.stylers.zoom[0], 14);
    const html = libreMap(dark, false, true);
    for (const key of ['action', 'location', 'success', 'secondary', 'surface', 'onAction']) {
      assert.ok(html.includes(colors[key]), key);
    }
  });
}

test('secondary roads use the regional palette at overview and finer lines on approach', () => {
  for (const { style, colors } of Object.values(mapKitStyles)) {
    const road = (tag, zoom) => style.findLast(rule => rule.tags?.any.includes(tag) &&
      rule.elements.startsWith('geometry') && rule.stylers.zoom &&
      rule.stylers.zoom[0] <= zoom && rule.stylers.zoom[1] >= zoom)?.stylers;
    for (const tag of ['road_4', 'road_5', 'road_6']) assert.equal(road(tag, 12).color, colors.road);
    assert.equal(road('road_minor', 12).visibility, 'off');
    for (const tag of ['road_6', 'road_7', 'road_minor']) {
      assert.equal(road(tag, 13).color, colors.minorRoad);
      assert.ok(road(tag, 13).scale < road('road_5', 12).scale);
    }
  }
});
