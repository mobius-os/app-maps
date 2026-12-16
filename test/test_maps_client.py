"""Offline geometry and timezone cases for the Maps CLI."""

import math
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from scripts import maps_client as maps


class GeometryTests(unittest.TestCase):
    def test_antipodes_are_half_a_circumference(self):
        for lat in (0, 2.5, 45, 90):
            with self.subTest(lat=lat):
                self.assertAlmostEqual(
                    maps.haversine_m(lat, 0, -lat, 180), math.pi * 6_371_000, delta=0.25
                )
        self.assertEqual(maps.haversine_m(0, 0, 0, 0), 0)

    def test_area_uses_the_box_span_not_the_shortcut_across_the_dateline(self):
        item = {"lat": "0", "lon": "0", "boundingbox": ["-1", "1", "-170", "170"]}
        with patch.object(maps, "nominatim_search", return_value=[item]), \
                patch.object(maps, "print_json") as emit:
            maps.cmd_area(SimpleNamespace(place=["Example"]))
        result = emit.call_args.args[0]
        self.assertAlmostEqual(result["dimensions"]["width_km"], 37806.275, places=2)
        self.assertGreater(result["approx_area_km2"], 8_000_000)


class TimezoneTests(unittest.TestCase):
    def lookup(self, **offsets):
        data = {"timeZone": "Example/City", **offsets}
        with patch.object(maps, "http_get", return_value=data), \
                patch.object(maps, "print_json") as emit:
            maps.cmd_timezone(SimpleNamespace(lat="0", lon="0"))
        return emit.call_args.args[0]["utc_offset"]

    @staticmethod
    def offset(seconds):
        # TimeAPI.io's shape: signed total seconds, no hours or minutes fields.
        return {"seconds": seconds, "milliseconds": seconds * 1000,
                "ticks": seconds * 10_000_000, "nanoseconds": seconds * 1_000_000_000}

    def test_provider_offsets_in_total_seconds_keep_their_sign_and_fraction(self):
        cases = {20700: "+05:45", -12600: "-03:30", -34200: "-09:30",
                 3600: "+01:00", 0: "+00:00", -1172: "-00:19:32"}
        for seconds, expected in cases.items():
            with self.subTest(seconds=seconds):
                self.assertEqual(self.lookup(currentUtcOffset=self.offset(seconds)), expected)

    def test_falls_back_to_standard_offset_and_keeps_zero_current(self):
        standard = self.offset(20700)
        self.assertEqual(self.lookup(standardUtcOffset=standard), "+05:45")
        self.assertEqual(self.lookup(currentUtcOffset={}, standardUtcOffset=standard),
                         "+05:45")
        self.assertEqual(self.lookup(currentUtcOffset=self.offset(0),
                                     standardUtcOffset=standard), "+00:00")

    def test_missing_offsets_do_not_invent_utc(self):
        self.assertIsNone(self.lookup())
        self.assertIsNone(self.lookup(currentUtcOffset=None, standardUtcOffset={}))
