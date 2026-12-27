"""Run with uv run --with osmium==4.4.0 scripts/belarus/test_extract.py."""
import contextlib
import io
import json
import unittest

from extract import Belarus
from details import Details


class AreasTest(unittest.TestCase):
    def test_local_roads_are_separate(self):
        for highway, expected in [('residential', 'minor'), ('service', 'access'),
                                  ('living_street', 'access'), ('footway', 'path')]:
            data = f"""<osm version="0.6">
              <node id="1" lat="53.9" lon="27.51"/><node id="2" lat="53.92" lon="27.52"/>
              <way id="1"><nd ref="1"/><nd ref="2"/><tag k="highway" v="{highway}"/></way>
            </osm>"""
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                Belarus().apply_buffer(data.encode(), 'osm', locations=True)
            self.assertEqual(json.loads(output.getvalue())[0], expected)

    def test_building_and_named_organisations(self):
        data = """<osm version="0.6">
          <node id="1" lat="53.9" lon="27.51"><tag k="shop" v="bakery"/>
            <tag k="name" v="Bread"/><tag k="name:ru" v="Хлеб"/></node>
          <node id="2" lat="53.92" lon="27.52"><tag k="shop" v="bakery"/></node>
          <node id="3" lat="53.9" lon="27.53"><tag k="addr:housenumber" v="7/2"/></node>
          <way id="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/>
            <tag k="building" v="yes"/><tag k="addr:housenumber" v="14А"/><tag k="amenity" v="school"/><tag k="name" v="School"/></way>
        </osm>"""
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            Details().apply_buffer(data.encode(), 'osm', locations=True)
        rows = [json.loads(row) for row in output.getvalue().splitlines()]
        self.assertCountEqual([row[:2] for row in rows],
                              [['business', 'Хлеб'], ['landmark', 'School'], ['building', '14А'], ['address', '7/2']])
        self.assertEqual({row[1]: row[3] for row in rows if len(row) == 4},
                         {'Хлеб': 'food', 'School': 'education'})

    def test_island_in_multipart_lake(self):
        data = b"""<osm version="0.6">
          <node id="1" lat="53.9" lon="27.51"/><node id="2" lat="53.92" lon="27.52"/>
          <node id="3" lat="53.9" lon="27.53"/><node id="4" lat="53.902" lon="27.516"/>
          <node id="5" lat="53.903" lon="27.517"/><node id="6" lat="53.902" lon="27.518"/>
          <way id="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way>
          <way id="2"><nd ref="3"/><nd ref="1"/></way>
          <way id="3"><nd ref="4"/><nd ref="5"/><nd ref="6"/><nd ref="4"/>
            <tag k="natural" v="wood"/></way>
          <relation id="1">
            <member type="way" ref="1" role="outer"/><member type="way" ref="2" role="outer"/>
            <member type="way" ref="3" role="inner"/>
            <tag k="type" v="multipolygon"/><tag k="natural" v="water"/>
          </relation>
        </osm>"""
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            Belarus().apply_buffer(data, 'osm', locations=True)
        features = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(features), 2)
        areas = {kind: rings for kind, _, rings in features}
        self.assertEqual(len(areas['water']), 2)
        self.assertCountEqual(areas['water'][1][:-1], areas['forest'][0][:-1])


if __name__ == '__main__':
    unittest.main()
