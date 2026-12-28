"""A-5.6: a sitemap and the structured data of the pages it lists. The sites are made up."""

from __future__ import annotations

import gzip
import json

import pytest
from fake_payload import FakePayload
from source_kit import SHOP, Fetch, settings

from zi_importers import runner
from zi_importers.common.payload_client import PayloadClient
from zi_importers.sources import html_sitemap

MAP = f"{SHOP}/sitemap.xml"
BODY = """
[links]
match = "/watches/"
"""


def urlset(*paths):
    return "<urlset>" + "".join(f"<url><loc>{SHOP}{path}</loc></url>" for path in paths) + "</urlset>"


def page(data, extra=""):
    return f'<html><head><script type="application/ld+json">{json.dumps(data)}</script></head><body>{extra}</body></html>'


PRODUCT = {"@context": "https://schema.org", "@type": "Product", "name": "Sample One", "sku": "SA-1",
           "material": "Steel", "description": "Their sales text.", "image": ["/media/1.jpg"],
           "offers": {"@type": "Offer", "price": "9999", "priceCurrency": "CHF"}}


def collect(tmp_path, pages, body=BODY):
    brand = settings(tmp_path, "html_sitemap", body, start=MAP)
    fetch = Fetch(pages)
    return brand, html_sitemap.collect(brand, fetch), fetch


def test_the_sitemap_index_is_followed_and_structured_data_is_read(tmp_path):
    index = f"<sitemapindex><sitemap><loc>{SHOP}/products.xml.gz</loc></sitemap></sitemapindex>"
    brand, found, fetch = collect(tmp_path, {
        MAP: index, f"{SHOP}/products.xml.gz": gzip.compress(urlset("/watches/1", "/about").encode()),
        f"{SHOP}/watches/1": page({"@graph": [{"@type": "Organization"}, PRODUCT]}),
    })
    assert f"{SHOP}/about" not in fetch.asked
    records, _, photos = runner.build_records(brand, found)
    assert records[0]["title"] == "Sample One" and records[0]["reference"] == "SA-1"
    assert records[0]["case_material"] == "Steel" and photos[0]["url"] == f"{SHOP}/media/1.jpg"
    text = json.dumps(records)
    assert "sales text" not in text and "9999" not in text


def test_a_selector_fills_what_the_structured_data_does_not_hold(tmp_path):
    body = BODY + '[fields]\ncase_diameter_mm = ".size"\nreference = ".ref"\n'
    brand, found, _ = collect(tmp_path, {MAP: urlset("/watches/1"), f"{SHOP}/watches/1": page(PRODUCT, '<p class="size">41 mm</p>')}, body)
    assert found.items[0].data["case_diameter_mm"] == "41" and found.items[0].data["reference"] == "SA-1"


def test_a_page_with_nothing_readable_is_listed(tmp_path):
    _, found, _ = collect(tmp_path, {MAP: urlset("/watches/1"), f"{SHOP}/watches/1": "<div id='app'></div>"})
    assert found.items == [] and not found.complete and "nothing readable" in found.problems[0][1]


def test_addresses_on_other_sites_are_left_out(tmp_path):
    _, _, fetch = collect(tmp_path, {MAP: "<urlset><url><loc>https://elsewhere.example.net/watches/1</loc></url></urlset>"})
    assert fetch.asked == [MAP]


@pytest.mark.parametrize("sitemap", [
    "<urlset><url><loc>https://elsewhere.example.net/watches/1</loc></url></urlset>",
    "<sitemapindex><sitemap><loc>https://elsewhere.example.net/products.xml</loc></sitemap></sitemapindex>",
], ids=["a watch page", "a further sitemap"])
def test_an_address_on_another_site_is_listed_and_leaves_the_run_incomplete(tmp_path, sitemap):
    # Issue 95, point 9: the watches behind it would be reported missing.
    _, found, _ = collect(tmp_path, {MAP: sitemap})
    assert not found.complete and found.problems[0][0].startswith("https://elsewhere.example.net/")


def test_a_page_on_another_site_that_is_no_watch_page_does_not_matter(tmp_path):
    _, found, _ = collect(tmp_path, {MAP: "<urlset><url><loc>https://elsewhere.example.net/about</loc></url></urlset>"})
    assert found.complete and found.problems == []


def test_a_file_that_unpacks_too_large_is_refused(tmp_path):
    brand = settings(tmp_path, "html_sitemap", "max_bytes = 1024\n" + BODY, start=MAP)
    with pytest.raises(ValueError, match="too large"):
        html_sitemap.collect(brand, Fetch({MAP: gzip.compress(b"x" * 100_000)}))


def saved_run(tmp_path, files):
    root = tmp_path / "saved"
    root.mkdir()
    listing = {}
    for number, (url, text) in enumerate(files.items()):
        suffix = "txt" if url.endswith("robots.txt") else "html"
        (root / f"{number}.{suffix}").write_text(text, encoding="utf-8")
        listing[url] = f"{number}.{suffix}"
    (root / "pages.json").write_text(json.dumps(listing), encoding="utf-8")
    fake = FakePayload()
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    fake.seed("sources", [{"id": 3, "name": "Sample source", "url": SHOP}])
    client = PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)
    brand = settings(tmp_path, "html_sitemap", BODY, start=MAP)
    return runner.run(brand, client=client, runs_dir=tmp_path / "runs", saved=root, now=lambda: "2026-12-23T10:00:00.000Z")


def test_a_bot_check_stops_this_importer(tmp_path):
    outcome = saved_run(tmp_path, {MAP: urlset("/watches/1", "/watches/2"),
                                   f"{SHOP}/watches/1": "<title>Just a moment...</title><div id='cf-challenge'></div>",
                                   f"{SHOP}/watches/2": page(PRODUCT)})
    assert (outcome.status, outcome.exit_code) == ("blocked", 3)
    assert f"{SHOP}/watches/2" not in outcome.requested


def test_a_robots_disallow_stops_this_importer(tmp_path):
    outcome = saved_run(tmp_path, {f"{SHOP}/robots.txt": "User-agent: *\nDisallow: /\n", MAP: urlset("/watches/1")})
    assert (outcome.status, outcome.requested) == ("failed", [f"{SHOP}/robots.txt"])
