"""A-5.6: a sitemap and the structured data of the pages it lists. The sites are made up."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fake_payload import FakePayload
from source_kit import SHOP, Fetch, settings

from zi_importers import config, runner
from zi_importers.common.payload_client import PayloadClient
from zi_importers.sources import html_sitemap

CONFIGS = Path(__file__).resolve().parents[2] / "configs"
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
        MAP: index, f"{SHOP}/products.xml.gz": urlset("/watches/1", "/about"),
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


SPECS = BODY + """
[fields]
title = "h1"
water_resistance_m = "label: Water resistance"
case_diameter_mm = "label: Diameter | Case size"
case_material = "label: Case"
limited_to = "label: Limited Edition"
"""


def read_specs(tmp_path, *bodies):
    """The records and the exception rows of pages that name their facts by a label only."""
    paths = [f"/watches/{number}" for number in range(len(bodies))]
    pages = {f"{SHOP}{path}": f"<h1>Sample {path[-1]}</h1>{body}" for path, body in zip(paths, bodies, strict=True)}
    brand, found, _ = collect(tmp_path, {MAP: urlset(*paths), **pages}, SPECS)
    records, rows, _ = runner.build_records(brand, found)
    return records, rows


def test_facts_written_as_label_and_value_lines_are_read(tmp_path):
    # One paragraph per section, a line per fact; the same brand spells a label in two ways.
    records, rows = read_specs(
        tmp_path,
        "<p>Steel<br>Water resistance: 5 ATM<br>Diameter: 38 mm<br>Lug-to-Lug: 44 mm</p>",
        "<div>Diameter: 43.40mm<br />Water-resistance: 30 m</div>",
        "<p><strong>Case size:</strong> 41,5 mm</p><p>The water resistance: never tested.</p>",
    )
    assert [(r.get("water_resistance_m"), r.get("case_diameter_mm")) for r in records] == [(50, 38), (30, 43.4), (None, 41.5)]
    assert rows == []


def test_facts_in_a_label_element_beside_a_value_element_are_read(tmp_path):
    records, rows = read_specs(
        tmp_path,
        '<div class="row"><div>Water Resistance</div><div>Pressure tested to 3ATM / 100\u2019 / 30m</div></div>'
        '<div class="row"><div>Case</div><div>Titanium</div></div>',
        "<details><summary><span>Limited Edition\u200b</span><span></span></summary><div><p>20</p></div></details>"
        "<dl><dt>Case:<dd>Steel<dt>Diameter<dd></dl><p>Something else</p>",
    )
    assert records[0]["water_resistance_m"] == 30 and records[0]["case_material"] == "Titanium"
    assert records[1]["limited_to"] == 20 and records[1]["case_material"] == "Steel"
    assert "case_diameter_mm" not in records[1] and rows == []


def test_a_page_with_several_versions_gives_only_what_they_share(tmp_path):
    version = "<table><tr><td>Case</td><td>{}</td></tr><tr><td>Water resistance</td><td>{}</td></tr><tr><td>Diameter</td><td>41 mm</td></tr></table>"
    records, rows = read_specs(tmp_path, version.format("Steel", "50 m") + version.format("Titanium", "5 ATM"),
                               version.format("Steel", "30 m") + version.format("STEEL", "50 m"))
    assert records[0]["case_diameter_mm"] == 41 and records[0]["water_resistance_m"] == 50
    assert "case_material" not in records[0]
    assert records[1]["case_material"] == "Steel" and "water_resistance_m" not in records[1]
    assert [(r["kind"], r["handle"], r["field"], r["value"]) for r in rows] == [
        ("dropped_value", "sample-atelier-sample-0", "case_material", "Steel / Titanium"),
        ("dropped_value", "sample-atelier-sample-1", "water_resistance_m", "30 m / 50 m"),
    ]
    assert "different values" in rows[0]["reason"]


PROSE = "Our case is a bridge between two worlds, shaped by hand over many patient weeks by the same two people, " * 2


def test_a_text_beside_a_label_that_is_no_fact_is_left_out_and_its_words_are_not_kept(tmp_path):
    # "Case" is a label on one site and the heading of a sales text on another; a brand's own prose is never stored.
    records, rows = read_specs(
        tmp_path,
        f"<h2>Case</h2><p>{PROSE}</p>",
        "<h2>Case</h2><p>We forge every case by hand.</p>",
        f"<h2>Water resistance</h2><p>{PROSE} 50 m</p>",
    )
    assert all("case_material" not in r and "water_resistance_m" not in r for r in records)
    assert [(r["kind"], r["handle"], r["field"], r["value"]) for r in rows] == [
        ("dropped_value", "sample-atelier-sample-0", "case_material", f"{len(PROSE.strip())} characters"),
        ("dropped_value", "sample-atelier-sample-1", "case_material", "28 characters"),
        ("dropped_value", "sample-atelier-sample-2", "water_resistance_m", f"{len(PROSE) + 4} characters"),
    ]
    assert "not a fact" in rows[0]["reason"] and "bridge" not in json.dumps(rows) + json.dumps(records)


def test_a_short_material_of_one_version_is_not_taken_for_the_whole_page(tmp_path):
    # Seen on a real page: two versions with a long list of materials, one with a short one. Which is this watch's?
    long = "White ceramic and carbon, with a caseback of sandblasted titanium, a crown of steel and two sapphire crystals"
    records, rows = read_specs(tmp_path, f"<dl><dt>Case</dt><dd>{long}</dd></dl><dl><dt>Case</dt><dd>Black titanium</dd></dl>")
    assert "case_material" not in records[0]
    assert [(r["field"], r["value"]) for r in rows] == [("case_material", f"{len(long)} characters / Black titanium")]


@pytest.mark.parametrize("fact", ["Violet DLC on sanded shot-blasted titanium.", "Stainless steel, snow-set with 400 brilliant-cut diamonds",
                                  "Titanium grade 5, black DLC coating"])
def test_a_plain_material_is_a_fact_with_or_without_a_full_stop(tmp_path, fact):
    records, rows = read_specs(tmp_path, f"<dl><dt>Case</dt><dd>{fact}</dd></dl>")
    assert records[0]["case_material"] == fact and rows == []


def test_a_sales_text_beside_a_label_also_takes_out_what_the_page_states_in_its_data(tmp_path):
    body = page({**PRODUCT, "material": "Steel"}, f"<h2>Case</h2><p>{PROSE}</p>")
    brand, found, _ = collect(tmp_path, {MAP: urlset("/watches/1"), f"{SHOP}/watches/1": body}, BODY + '[fields]\ncase_material = "label: Case"\n')
    records, rows, _ = runner.build_records(brand, found)
    assert "case_material" not in records[0] and [r["field"] for r in rows] == ["case_material"]


def test_words_on_two_lines_are_read_as_two_words_by_a_selector_too(tmp_path):
    records, _ = read_specs(tmp_path, "")
    assert records[0]["title"] == "Sample 0"
    brand, found, _ = collect(tmp_path, {MAP: urlset("/watches/1"), f"{SHOP}/watches/1": "<h1>Made<br>Up <b>O</b>ne</h1>"}, BODY + '[fields]\ntitle = "h1"\n')
    assert found.items[0].data["title"] == "Made Up One"


def test_a_page_that_is_not_a_watch_page_is_listed_and_makes_no_record(tmp_path):
    # A sitemap often names the page of a whole collection beside its watches; only the page's own class tells them apart.
    body = BODY + '[fields]\ntitle = "body.watch-page h1"\n'
    _, found, _ = collect(tmp_path, {MAP: urlset("/watches/all", "/watches/1"),
                                     f"{SHOP}/watches/all": "<body class='collection-page'><h1>All watches</h1></body>",
                                     f"{SHOP}/watches/1": "<body class='watch-page'><h1>One</h1></body>"}, body)
    assert [item.data["title"] for item in found.items] == ["One"]
    assert [url for url, _ in found.problems] == [f"{SHOP}/watches/all"]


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


# The two real settings files, on made-up pages built the way those sites build theirs. The run on the brands' own pages is
# in the evidence of A-5.6: their pages are not ours to publish here.


def read_brand(name, pages):
    brand = config.load_config(CONFIGS / f"{name}.toml")
    start = brand.start_urls[0]
    site = start.rsplit("/", 1)[0]
    sitemap = "<urlset>" + "".join(f"<url><loc>{site}{path}</loc></url>" for path in pages) + "</urlset>"
    found = html_sitemap.collect(brand, Fetch({start: sitemap, **{f"{site}{path}": body for path, body in pages.items()}}))
    records, rows, photos = runner.build_records(brand, found)
    return records, rows, photos


def test_the_armin_strom_settings_read_a_page_built_like_theirs():
    fold = ('<details><summary><span class="e-n-accordion-item-title-header"><div class="e-n-accordion-item-title-text">{}</div></span>'
            '<span><svg></svg></span></summary><div><div class="elementor-widget-text-editor"><p>{}</p></div></div></details>')
    body = page({"@graph": [{"@type": "Product", "name": "Made Up Titanium", "sku": "XX26-MU.1", "category": "Uncategorised"}]},
                fold.format("Case", "Titanium,<br>Sapphire crystal<br>Water-resistance: 5 ATM<br />Diameter: 43.40mm<br>Height: 9.38 mm"
                                    "<br>Lug-to-Lug: 18 mm")
                + fold.format("Strap\u200b", "Width lugs/buckle: 23/20 mm") + fold.format("Limited Edition", "20"))
    records, rows, _ = read_brand("armin-strom", {"/watch-collections/made-up/": body, "/news/": "<h1>News</h1>"})
    assert len(records) == 1 and rows == []
    wanted = {"title": "Made Up Titanium", "reference": "XX26-MU.1", "case_diameter_mm": 43.4, "thickness_mm": 9.38,
              "water_resistance_m": 50, "limited_to": 20}
    assert {name: records[0].get(name) for name in wanted} == wanted and "case_material" not in records[0]


def test_the_urwerk_settings_read_a_page_built_like_theirs():
    def table(**facts):
        return "".join(f'<div class="row watch-spec-line"><div class="col-6">{label.replace("_", " ")}</div>'
                       f'<div class="col-6">{value}</div></div>' for label, value in facts.items())

    def watch(name, *tables):
        return f'<body class="path-node page-node-type-watch"><h1>{name}</h1>{"".join(tables)}</body>'

    shared = {"Dimensions": "44,81 mm x 53,55 mm x 18,38 mm", "Power_reserve": "48 hours"}
    records, rows, photos = read_brand("urwerk", {
        "/collections/made-up": '<body class="path-node page-node-type-collection"><h1>Made-up</h1></body>',
        "/collections/made-up/xx-1": watch("XX-1", table(**shared, Case="Black ceramic", Water_resistance="Pressure-tested to 3ATM"),
                                           table(**shared, Case="White ceramic", Water_Resistance="Pressure tested to 3 ATM / 100\u2019 / 30m")),
        "/collections/made-up/xx-2": watch("XX-2", table(Case_dimensions="41mm x 49.7mm x 14mm", Case_material="Titanium"),
                                           '<div class="variation-img"><img src="/files/xx-2.jpg"></div>'),
    })
    assert [(r["title"], r["case_diameter_text"], r.get("case_material"), r.get("water_resistance_m"), r.get("power_reserve_h"))
            for r in records] == [("XX-1", "44,81 mm x 53,55 mm x 18,38 mm", None, 30, 48),
                                  ("XX-2", "41mm x 49.7mm x 14mm", "Titanium", None, None)]
    assert [(r["kind"], r["field"]) for r in rows] == [("dropped_value", "case_material"), ("unreadable_page", None)]
    assert [p["permission"] for p in photos] == ["not_cleared"]
