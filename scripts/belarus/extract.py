"""Write OSM display features as newline-delimited [kind, name, geometry]."""
import json
import sys
import osmium

def emit(kind, name, points):
    print(json.dumps([kind, name, points], ensure_ascii=False, separators=(',', ':')))

class Belarus(osmium.SimpleHandler):
    def node(self, node):
        kind = node.tags.get('place')
        if kind in ('city', 'town', 'village', 'hamlet'):
            emit(kind, node.tags.get('name:ru') or node.tags.get('name', ''), [node.location.lon, node.location.lat])

    def way(self, way):
        tags = way.tags
        road = tags.get('highway', '').removesuffix('_link')
        if road in ('motorway', 'trunk', 'primary'):
            kind = 'major'
        elif road in ('secondary', 'tertiary'):
            kind = 'regional'
        elif road in ('service', 'living_street'):
            kind = 'access'
        elif road in ('footway', 'cycleway', 'path', 'track', 'steps'):
            kind = 'path'
        elif road in ('residential', 'unclassified', 'pedestrian'):
            kind = 'minor'
        elif tags.get('waterway') == 'river':
            kind = 'river'
        elif tags.get('admin_level') == '2' and tags.get('boundary') == 'administrative':
            kind = 'border'
        else:
            return
        if not all(n.location.valid() for n in way.nodes):
            return
        pts = [[round(n.lon, 6), round(n.lat, 6)] for n in way.nodes]
        if len(pts) >= 2:
            emit(kind, tags.get('name:ru') or tags.get('name', ''), pts)

    geometry = osmium.geom.GeoJSONFactory()

    def area(self, area):
        # Osmium assembles closed ways and multipolygon relations, including holes.
        tags = area.tags
        natural, landuse = tags.get('natural'), tags.get('landuse')
        if (natural == 'water' or landuse in ('reservoir', 'basin')
                or tags.get('waterway') == 'riverbank'):
            kind = 'water'
        elif tags.get('leisure') in ('park', 'garden', 'nature_reserve') or landuse == 'recreation_ground':
            kind = 'park'
        elif natural == 'wood' or landuse == 'forest':
            kind = 'forest'
        else:
            return
        polygons = json.loads(self.geometry.create_multipolygon(area))['coordinates']
        for rings in polygons:
            emit(kind, '', rings)

if __name__ == '__main__':
    # Retain relation types for the first pass, even when only member ways carry tags.
    keys = osmium.filter.KeyFilter('type', 'place', 'highway', 'waterway', 'boundary',
                                   'natural', 'landuse', 'leisure')
    Belarus().apply_file(sys.argv[1], locations=True, filters=[keys])
