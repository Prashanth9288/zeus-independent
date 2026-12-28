"""Issue 95, points 10 and 11: a number is stored in the unit of its key, or it is refused and listed."""

from __future__ import annotations

import json

import pytest
from source_kit import SHOP, Fetch, settings

from zi_importers import runner
from zi_importers.sources import json_endpoint
from zi_importers.sources.base import text_value


@pytest.mark.parametrize(("name", "text", "number"), [
    ("water_resistance_m", "10 bar", 100),
    ("water_resistance_m", "3 ATM (30 metres)", 30),
    ("water_resistance_m", "Water-resistant to 100 m", 100),
    ("water_resistance_m", "30m / 3 bar", 30),
    ("water_resistance_m", "1,000 m", 1000),
    ("water_resistance_m", "50", 50),
    ("power_reserve_h", "8 days", 192),
    ("power_reserve_h", "2.5 days", 60),
    ("power_reserve_h", "72-hour power reserve", 72),
    ("power_reserve_h", "approx. 65h.", 65),
    ("power_reserve_h", "70 heures", 70),
    ("case_diameter_mm", "11.925 mm", 11.925),
    ("case_diameter_mm", "11,925 mm", 11.925),
    ("case_diameter_mm", "40,5 mm", 40.5),
    ("case_diameter_mm", "\u00d8 41 mm", 41),
    ("thickness_mm", "9.8", 9.8),
])
def test_a_measure_is_stored_in_the_unit_of_its_key(name, text, number):
    assert float(text_value(name, text)) == number


@pytest.mark.parametrize(("name", "text"), [
    ("water_resistance_m", "330 feet"),
    ("water_resistance_m", "10 hours"),
    ("water_resistance_m", "100 m / 5 bar"),
    ("power_reserve_h", "8 weeks"),
    ("power_reserve_h", "2 barrels"),
    ("case_diameter_mm", '1.6"'),
    ("case_diameter_mm", "4.1 cm"),
    ("case_diameter_mm", "41 x 47.2 mm"),
    ("case_diameter_mm", "1.234,5 mm"),
])
def test_an_unknown_unit_is_refused_and_listed(tmp_path, name, text):
    api = f"{SHOP}/api/watches"
    brand = settings(tmp_path, "json_endpoint", f'[links]\nitems = "watches"\n[fields]\nreference = "ref"\n{name} = "size"\n',
                     start=api)
    page = {"watches": [{"ref": "SA-1", "size": text}]}
    (record,), rows, _ = runner.build_records(brand, json_endpoint.collect(brand, Fetch({api: json.dumps(page)})))
    assert name not in record
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", name)]


@pytest.mark.parametrize(("name", "text", "number"), [
    ("limited_to", "1,000 pieces", 1000),
    ("year_introduced", "2019 (March)", 2019),
    ("retail_price_original", "CHF 12.500", 12500),
])
def test_prices_counts_and_years_are_read_as_before(name, text, number):
    assert float(text_value(name, text)) == number
