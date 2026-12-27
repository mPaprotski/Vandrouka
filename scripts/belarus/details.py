"""OSM building footprints and named organisations for the separate detail tiles."""
import json
import sys
import osmium

KEYS = ('amenity', 'shop', 'office', 'craft', 'tourism', 'healthcare', 'leisure')
PUBLIC = {'hospital', 'clinic', 'school', 'university', 'college', 'library', 'theatre',
          'arts_centre', 'townhall', 'cinema', 'marketplace', 'police', 'fire_station'}
EXCLUDE = {'no', 'vacant', 'closed', 'construction', 'parking', 'parking_space', 'bench',
           'bicycle_parking', 'waste_basket', 'recycling', 'toilets', 'shelter',
           'post_box', 'drinking_water', 'fountain', 'vending_machine', 'atm'}

def category(key, value):
    if key == 'healthcare' or value in ('hospital', 'clinic', 'pharmacy', 'doctors', 'dentist', 'veterinary'):
        return 'medical'
    if value in ('school', 'university', 'college', 'kindergarten', 'library', 'language_school', 'music_school'):
        return 'education'
    if value in ('cafe', 'restaurant', 'fast_food', 'bar', 'pub', 'ice_cream', 'food_court', 'bakery'):
        return 'food'
    if value in ('bank', 'bureau_de_change', 'money_transfer'):
        return 'finance'
    if value in ('fuel', 'charging_station', 'car_wash', 'car_repair', 'car_rental', 'tyres'):
        return 'auto'
    if value in ('hotel', 'hostel'):
        return 'hotel'
    if key == 'leisure':
        return 'sport'
    if key == 'tourism' or value in ('cinema', 'arts_centre', 'theatre', 'community_centre'):
        return 'culture'
    if key == 'shop' or value == 'marketplace':
        return 'shop'
    return 'service'

def house_number(tags):
    return (tags.get('addr:housenumber') or '').strip()

def organisation(tags):
    name = (tags.get('name:ru') or tags.get('name') or '').strip()
    if not name:
        return None
    for key in KEYS:
        value = tags.get(key)
        if not value or value in EXCLUDE:
            continue
        if key == 'tourism' and value not in ('museum', 'gallery', 'hotel', 'hostel', 'zoo', 'aquarium'):
            continue
        if key == 'leisure' and value not in ('sports_centre', 'fitness_centre', 'stadium', 'water_park'):
            continue
        prominent = value in PUBLIC or value in ('museum', 'stadium', 'mall', 'zoo')
        return ('landmark' if prominent else 'business', name, category(key, value))
    return None

class Details(osmium.SimpleHandler):
    geometry = osmium.geom.GeoJSONFactory()

    def node(self, node):
        poi = organisation(node.tags)
        if not node.location.valid():
            return
        point = [node.location.lon, node.location.lat]
        if poi:
            print(json.dumps([poi[0], poi[1], point, poi[2]], ensure_ascii=False))
        elif house_number(node.tags) and not node.tags.get('entrance'):
            print(json.dumps(['address', house_number(node.tags), point], ensure_ascii=False))

    def area(self, area):
        tags = area.tags
        building = tags.get('building') not in (None, 'no', 'demolished', 'ruins')
        poi = organisation(tags)
        if not building and not poi:
            return
        polygons = json.loads(self.geometry.create_multipolygon(area))['coordinates']
        if building:
            for rings in polygons:
                print(json.dumps(['building', house_number(tags), rings], ensure_ascii=False, separators=(',', ':')))
        if poi and polygons:
            # One label for a campus, even if its outline consists of several polygons.
            ring = max(polygons, key=lambda p: len(p[0]))[0]
            x, y = zip(*ring)
            print(json.dumps([poi[0], poi[1], [(min(x)+max(x))/2, (min(y)+max(y))/2], poi[2]], ensure_ascii=False))

if __name__ == '__main__':
    Details().apply_file(sys.argv[1], locations=True,
                         filters=[osmium.filter.KeyFilter('type', 'building', 'addr:housenumber', *KEYS)])
