"""A-5.3: archived pages of discontinued models. The pages are made up."""

from __future__ import annotations

import json

from source_kit import Fetch, settings

from zi_importers import runner
from zi_importers.sources import wayback

OLD = "https://www.sample-atelier.example.com/old/one"
CDX = f"https://web.archive.org/cdx/search/cdx?url={OLD.replace(':', '%3A').replace('/', '%2F')}" \
      "&output=json&filter=statuscode%3A200&limit=-1"
COPY = f"https://web.archive.org/web/20190301120000id_/{OLD}"
PAGE = '<h1>Sample One</h1><p class="ref">SA-1</p><img class="g" src="/img/one.jpg">'
BODY = """
[fields]
title = "h1"
reference = ".ref"
[constants]
production_status = "Discontinued"
[photos]
selector = "img.g@src"
credit = "Sample Atelier"
"""


def archive(listing=None):
    rows = [["urlkey", "timestamp", "original"], ["k", "20190301120000", OLD]] if listing is None else listing
    return Fetch({CDX: json.dumps(rows), COPY: PAGE})


def test_the_latest_copy_is_read_and_credited(tmp_path):
    brand = settings(tmp_path, "wayback", BODY, start=OLD)
    fetch = archive()
    records, _, photos = runner.build_records(brand, wayback.collect(brand, fetch))
    assert fetch.asked == [CDX, COPY]
    assert records[0]["reference"] == "SA-1" and records[0]["source_url"] == COPY
    assert records[0]["production_status"] == "discontinued"
    assert photos[0]["url"] == "https://web.archive.org/web/20190301120000im_/https://www.sample-atelier.example.com/img/one.jpg"
    assert photos[0]["credit"] == "Sample Atelier (Internet Archive copy, 1 March 2019)"
    assert photos[0]["permission"] == "public_credited"


def test_a_photo_of_a_model_not_known_to_be_discontinued_is_not_cleared(tmp_path):
    brand = settings(tmp_path, "wayback", BODY.replace('production_status = "Discontinued"', ""), start=OLD)
    _, _, photos = runner.build_records(brand, wayback.collect(brand, archive()))
    assert photos[0]["permission"] == "not_cleared"


def test_an_address_the_archive_never_copied_is_listed(tmp_path):
    brand = settings(tmp_path, "wayback", BODY, start=OLD)
    found = wayback.collect(brand, archive(listing=[]))
    assert found.items == [] and not found.complete and "no copy" in found.problems[0][1]


def test_the_source_row_is_the_archive_not_the_brand(tmp_path):
    brand = settings(tmp_path, "wayback", BODY, start=OLD)
    assert wayback.source_hosts(brand) == ("web.archive.org",)
