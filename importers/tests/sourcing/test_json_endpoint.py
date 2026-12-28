"""A-5.5: a brand with a JSON endpoint of its own. The data is made up."""

from __future__ import annotations

import json

import pytest
from source_kit import SHOP, Fetch, settings

from zi_importers import config, runner
from zi_importers.sources import json_endpoint

API = f"{SHOP}/api/watches"
BODY = """
[links]
items = "data.watches"
url = "path"
next = "data.next"
[fields]
title = "name"
reference = "ref"
case_diameter_mm = "case.size"
retail_price_original = "list.amount"
[constants]
retail_currency = "CHF"
"""


def watch(ref, **more):
    return {"name": "Sample " + ref, "ref": ref, "path": f"/watches/{ref}", "case": {"size": "41 mm"}, **more}


def answer(watches, following=None):
    return json.dumps({"data": {"watches": watches, "next": following}})


def test_the_list_is_followed_page_by_page(tmp_path):
    brand = settings(tmp_path, "json_endpoint", BODY, start=API)
    fetch = Fetch({API: answer([watch("SA-1", list={"amount": 9500})], "/api/watches?page=2"),
                   f"{API}?page=2": answer([watch("SA-2")])})
    records, rows, _ = runner.build_records(brand, json_endpoint.collect(brand, fetch))
    assert [r["reference"] for r in records] == ["SA-1", "SA-2"]
    first = records[0]
    assert first["case_diameter_mm"] == 41 and first["retail_price_original"] == 9500
    assert first["retail_source_url"] == first["source_url"] == f"{SHOP}/watches/SA-1"
    assert "retail_price_original" not in records[1] and rows == []


def test_a_next_link_to_another_site_is_not_followed(tmp_path):
    brand = settings(tmp_path, "json_endpoint", BODY, start=API)
    fetch = Fetch({API: answer([watch("SA-1")], "https://elsewhere.example.net/next")})
    json_endpoint.collect(brand, fetch)
    assert fetch.asked == [API]


def test_a_list_that_is_not_there_is_an_error(tmp_path):
    brand = settings(tmp_path, "json_endpoint", BODY, start=API)
    with pytest.raises(ValueError, match="data.watches"):
        json_endpoint.collect(brand, Fetch({API: '{"data": {}}'}))


def test_the_path_of_the_list_is_required(tmp_path):
    with pytest.raises(config.ConfigError, match="items"):
        settings(tmp_path, "json_endpoint", BODY.replace('items = "data.watches"\n', ""), start=API)


@pytest.mark.parametrize("following", [2, True, "https://elsewhere.example.net/next", f"{API.replace('https', 'http')}?page=2"])
def test_a_next_page_that_cannot_be_followed_leaves_the_run_incomplete(tmp_path, following):
    # Issue 95, point 8: every later watch would be reported missing.
    brand = settings(tmp_path, "json_endpoint", BODY, start=API)
    found = json_endpoint.collect(brand, Fetch({API: answer([watch("SA-1")], following)}))
    assert len(found.items) == 1 and not found.complete
    assert str(following) in " ".join(found.problems[0])


@pytest.mark.parametrize("following", [None, "", False])
def test_no_next_page_is_the_end_of_the_list(tmp_path, following):
    brand = settings(tmp_path, "json_endpoint", BODY, start=API)
    found = json_endpoint.collect(brand, Fetch({API: answer([watch("SA-1")], following)}))
    assert found.complete and found.problems == []
