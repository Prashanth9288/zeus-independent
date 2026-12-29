"""A-5.8: every kind of importer, from saved pages through the runner and the loader.

One made-up brand, one run per kind of source: the run proposes, a person approves, the loader writes, and the same pages
give nothing to do the next time. Nothing touches the network: pages come from a folder, the database is the double.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fake_payload import FakePayload

from zi_importers import config, runner, sources
from zi_importers.common.payload_client import PayloadClient

SHOP = "https://www.sample-atelier.example.com"
NOW = "2026-12-23T10:00:00.000Z"
PRODUCT = {"@context": "https://schema.org", "@type": "Product", "name": "Sample One", "sku": "SA-1",
           "material": "Steel", "description": "Their own sales words.", "image": ["/media/1.jpg"],
           "offers": {"@type": "Offer", "price": "9999", "priceCurrency": "CHF"}}
WATCH_PAGE = '<h1>Sample One</h1><p class="ref">SA-1</p><p class="blurb">Their own sales words.</p><p class="price">9999</p>'
OLD = f"{SHOP}/old/one"
CDX = f"https://web.archive.org/cdx/search/cdx?url={OLD.replace(':', '%3A').replace('/', '%2F')}" \
      "&output=json&filter=statuscode%3A200&limit=-1"
COPY = f"https://web.archive.org/web/20190301120000id_/{OLD}"

# kind: (settings after the common lines, {address: (file name, content)}, the Sources row's address)
CASES = {
    "html_pages": (
        f'start_urls = ["{SHOP}/watches"]\n[links]\nproduct = "a.product@href"\n[fields]\ntitle = "h1"\nreference = ".ref"\n',
        {f"{SHOP}/watches": ("list.html", '<a class="product" href="/watches/1">One</a>'),
         f"{SHOP}/watches/1": ("one.html", WATCH_PAGE)},
        SHOP,
    ),
    "html_sitemap": (
        f'start_urls = ["{SHOP}/sitemap.xml"]\n[links]\nmatch = "/watches/"\n',
        {f"{SHOP}/sitemap.xml": ("map.xml", f"<urlset><url><loc>{SHOP}/watches/1</loc></url></urlset>"),
         f"{SHOP}/watches/1": ("one.html", f'<script type="application/ld+json">{json.dumps(PRODUCT)}</script>')},
        SHOP,
    ),
    "products_json": (
        f'start_urls = ["{SHOP}"]\n[fields]\ntitle = "title"\nreference = "variants.0.sku"\n',
        {f"{SHOP}/products.json?limit=250&page=1": ("p1.json", json.dumps({"products": [
            {"handle": "one", "title": "Sample One", "body_html": "<p>Their own sales words.</p>",
             "variants": [{"sku": "SA-1", "price": "9999.00"}]}]})),
         f"{SHOP}/products.json?limit=250&page=2": ("p2.json", '{"products": []}')},
        SHOP,
    ),
    "json_endpoint": (
        f'start_urls = ["{SHOP}/api/watches"]\n[links]\nitems = "watches"\nurl = "path"\n[fields]\ntitle = "name"\nreference = "ref"\n',
        {f"{SHOP}/api/watches": ("list.json", json.dumps({"watches": [
            {"name": "Sample One", "ref": "SA-1", "path": "/watches/1", "story": "Their own sales words.", "price": 9999}]}))},
        SHOP,
    ),
    "wayback": (
        f'start_urls = ["{OLD}"]\n[fields]\ntitle = "h1"\nreference = ".ref"\n[constants]\nproduction_status = "discontinued"\n',
        {CDX: ("cdx.json", json.dumps([["urlkey", "timestamp", "original"], ["k", "20190301120000", OLD]])),
         COPY: ("old.html", WATCH_PAGE)},
        "https://web.archive.org",
    ),
    "csv": (
        'file = "watches.csv"\n',
        {},
        "file supplied by the brand",
    ),
}


def saved_site(folder: Path, pages: dict) -> Path:
    folder.mkdir()
    for name, content in pages.values():
        (folder / name).write_text(content, encoding="utf-8")
    (folder / "pages.json").write_text(json.dumps({url: name for url, (name, _) in pages.items()}), encoding="utf-8")
    return folder


def test_every_kind_of_source_has_a_case() -> None:
    assert set(CASES) == set(sources.KINDS)


@pytest.mark.parametrize("kind", sorted(CASES))
def test_a_run_is_proposed_approved_loaded_and_then_has_nothing_to_do(tmp_path: Path, kind: str) -> None:
    body, pages, source_url = CASES[kind]
    (tmp_path / "watches.csv").write_text("title,reference,description\nSample One,SA-1,Their own sales words.\n", encoding="utf-8")
    settings = tmp_path / "brand.toml"
    settings.write_text(f'brand = "sample-atelier"\nsource = "Sample source"\nkind = "{kind}"\n{body}', encoding="utf-8")
    fake = FakePayload()
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    fake.seed("sources", [{"id": 3, "name": "Sample source", "url": source_url, "dailyLimit": 100}])
    client = PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)
    saved = saved_site(tmp_path / "site", pages) if pages else None

    def go():
        return runner.run(config.load_config(settings), client=client, saved=saved, runs_dir=tmp_path / "runs", now=lambda: NOW)

    first = go()
    assert (first.status, first.exit_code) == ("pending_approval", 0), first.message
    assert first.diff["create"] == ["sample-atelier-sa-1"]
    assert fake.docs("watches") == []  # nothing is written before a person approves

    fake.collections["import-runs"][-1]["status"] = "approved"
    done = runner.apply_run(first.run_id, client=client, runs_dir=tmp_path / "runs", now=lambda: NOW)
    assert (done.status, done.exit_code) == ("applied", 0), done.message

    (watch,) = fake.docs("watches")
    assert watch["title"] == "Sample One" and watch["reference"] == "SA-1"
    assert watch["importRunId"] == f"run-{first.run_id}"
    assert "status" not in watch  # an importer never sets it: a new row is a draft by the table's default
    written = json.dumps(watch)
    assert "sales words" not in written and "9999" not in written  # no copied prose, no selling price

    second = go()
    assert (second.status, second.diff["create"], second.diff["update"], second.diff["conflicts"]) == ("applied", [], [], [])
    assert len(fake.docs("watches")) == 1
