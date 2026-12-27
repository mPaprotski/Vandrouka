import { palettes } from '../design/palettes.ts';

function mapKitStyle(c: typeof palettes.light) {
  const paint = (elements: string, color: string, ...any: string[]) => ({
    ...(any.length ? { tags: { any } } : {}), elements, stylers: { color },
  });
  // MapKit applies overlapping rules in order, from broad groups to specific features.
  const style = [
    // At city zoom the locality polygon covers the underlying land.
    { types: 'polygon', ...paint('geometry.fill', c.land, 'land', 'landcover', 'urban_area',
      'residential', 'industrial', 'locality', 'district') },
    paint('geometry.fill', c.park, 'vegetation', 'park', 'national_park'),
    paint('geometry', c.water, 'water'),
    paint('geometry.fill', c.tinted, 'building'),
    paint('geometry.outline', c.border, 'building'),
    { tags: { any: ['road'] }, elements: 'geometry.outline', stylers: { visibility: 'off' } },
    paint('geometry.fill', c.road, 'road'),
    paint('geometry.fill', c.minorRoad, 'road_6', 'road_7', 'road_minor', 'road_unclassified', 'road_limited'),
    paint('geometry.fill', c.accent, 'road_1', 'road_2', 'road_3'),
    { tags: { any: ['road_1', 'road_2', 'road_3'] }, elements: 'geometry.fill',
      stylers: { zoom: [0, 12], scale: 1.25 } },
    // Match the mid-weight offline network before local streets enter at MapLibre z12.
    { tags: { any: ['road_4', 'road_5', 'road_6'] }, elements: 'geometry.fill',
      stylers: { zoom: [10, 12], color: c.road, scale: 1.18 } },
    { tags: { any: ['road_7', 'road_minor', 'road_unclassified', 'road_limited', 'path'] },
      elements: 'geometry', stylers: { zoom: [0, 12], visibility: 'off' } },
    { tags: { any: ['road_6', 'road_7', 'road_minor', 'road_unclassified', 'road_limited', 'path'] },
      elements: 'geometry.fill', stylers: { zoom: [13, 16], color: c.minorRoad, scale: 0.75 } },
    paint('label.text.fill', c.label),
    paint('label.text.outline', c.land),
    // MapKit uses zoom 12 at the same overview where MapLibre uses 11.
    { tags: { any: ['transit', 'transit_location', 'transit_stop', 'transit_entrance'] },
      elements: 'label', stylers: { visibility: 'off' } },
    { tags: { any: ['road', 'district', 'poi', 'address', 'water'] },
      elements: 'label', stylers: { zoom: [0, 13], visibility: 'off' } },
    { elements: 'label.icon', stylers: { zoom: [0, 13], visibility: 'off' } },
    { tags: { any: ['road'] }, elements: 'label.text', stylers: { zoom: [14, 19], scale: 0.9 } },
    { tags: { any: ['poi', 'district', 'address'] },
      elements: 'label', stylers: { zoom: [14, 19], opacity: 0.52 } },
  ];
  return { style, colors: c };
}

export const mapKitStyles = {
  light: mapKitStyle(palettes.light),
  dark: mapKitStyle(palettes.dark),
};
