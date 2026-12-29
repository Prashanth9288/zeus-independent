"""A-5.5: a brand shop's products.json. The data is made up."""

from __future__ import annotations

import json

import pytest
from source_kit import SHOP, Fetch, settings

from zi_importers import config, runner
from zi_importers.sources import products_json

BODY = """
[links]
only_path = "product_type"
only_value = "Watch"
[fields]
title = "title"
reference = "variants.0.sku"
case_material = "options.0.values.0"
[photos]
selector = "images.src"
"""


def product(handle, sku, kind="Watch"):
    return {"handle": handle, "title": handle.title(), "product_type": kind, "body_html": "<p>Sales text.</p>",
            "variants": [{"sku": sku, "price": "12500.00", "compare_at_price": "15000.00"}],
            "options": [{"name": "Case", "values": ["Steel"]}],
            "images": [{"src": "https://cdn.example.com/a.jpg"}]}


def pages(*batches):
    return Fetch({f"{SHOP}/products.json?limit=250&page={n}": json.dumps({"products": batch})
                  for n, batch in enumerate([*batches, []], start=1)})


def test_every_page_of_products_is_read_and_only_watches_are_kept(tmp_path):
    brand = settings(tmp_path, "products_json", BODY)
    fetch = pages([product("one", "SA-1"), product("strap", "ST-1", "Strap")], [product("two", "SA-2")])
    found = products_json.collect(brand, fetch)
    assert [item.data["reference"] for item in found.items] == ["SA-1", "SA-2"]
    assert found.items[0].url == f"{SHOP}/products/one" and found.items[0].data["case_material"] == "Steel"
    assert found.items[0].photos == ["https://cdn.example.com/a.jpg"] and found.complete


def test_a_shop_price_never_reaches_a_record(tmp_path):
    brand = settings(tmp_path, "products_json", BODY)
    records, _, _ = runner.build_records(brand, products_json.collect(brand, pages([product("one", "SA-1")])))
    text = json.dumps(records)
    assert "12500" not in text and "15000" not in text and "estimate" not in text and "retail" not in text
    assert "Sales text" not in text


@pytest.mark.parametrize("line", ['retail_price_original = "variants.0.price"', 'year_text = "variants.0.price"'])
def test_a_price_cannot_be_mapped(tmp_path, line):
    with pytest.raises(config.ConfigError, match="price"):
        settings(tmp_path, "products_json", BODY.replace('title = "title"', f'title = "title"\n{line}')
                 + '\n[constants]\nretail_currency = "CHF"\n')


@pytest.mark.parametrize("answer", ["<html>not json</html>", '{"items": []}'])
def test_an_answer_that_is_not_a_product_list_is_an_error(tmp_path, answer):
    brand = settings(tmp_path, "products_json", BODY)
    with pytest.raises(ValueError, match="product list"):
        products_json.collect(brand, Fetch({f"{SHOP}/products.json?limit=250&page=1": answer}))


def test_the_page_limit_leaves_the_run_incomplete(tmp_path):
    brand = settings(tmp_path, "products_json", "max_pages = 1\n" + BODY)
    found = products_json.collect(brand, pages([product("one", "SA-1")]))
    assert not found.complete and found.problems
