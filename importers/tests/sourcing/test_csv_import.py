"""A-5.3: a CSV file from the owner or a brand. The data is made up."""

from __future__ import annotations

import pytest
from fake_payload import FakePayload
from source_kit import settings

from zi_importers import config, runner
from zi_importers.common.payload_client import PayloadClient
from zi_importers.sources import csv_import

CSV = ('﻿title,reference,case_diameter_mm,retail_price_original,retail_source_url,source_url,description,colour\r\n'
       'Sample One,SA-1,"40,5 mm","12,500",https://example.com/price,https://example.com/1,Their own words,blue\r\n'
       'Sample Two,SA-2,38,9000,,,,\r\n'
       ',,,,,,,\r\n')


def brand(tmp_path, text=CSV, body="[constants]\nretail_currency = \"CHF\"\n"):
    (tmp_path / "watches.csv").write_text(text, encoding="utf-8", newline="")
    return settings(tmp_path, "csv", 'file = "watches.csv"\n' + body, start=None)


def test_columns_named_like_record_keys_are_read(tmp_path):
    records, rows, _ = runner.build_records(brand(tmp_path), csv_import.collect(brand(tmp_path), None))
    first, second = records
    assert first["reference"] == "SA-1" and first["case_diameter_mm"] == 40.5
    assert first["retail_price_original"] == 12500 and first["source_url"] == "https://example.com/1"
    assert first["retail_source_url"] == "https://example.com/price" and "description" not in first
    assert "retail_price_original" not in second  # a price with no source link is left out and listed
    fields = {(row["kind"], row["field"]) for row in rows}
    assert ("unknown_field", "description") in fields and ("unknown_field", "colour") in fields
    assert ("dropped_value", "retail_price") in fields


def test_a_field_map_names_other_column_headings(tmp_path):
    body = '[fields]\ntitle = "Model name"\nreference = "Ref no."\n'
    chosen = brand(tmp_path, "Model name,Ref no.\r\nSample One,SA-1\r\n", body)
    found = csv_import.collect(chosen, None)
    assert found.items[0].data == {"title": "Sample One", "reference": "SA-1"} and found.items[0].url == ""


def test_a_row_for_another_brand_is_refused(tmp_path):
    found = csv_import.collect(brand(tmp_path, "brand,title\r\nsample-forge,Sample\r\nsample-atelier,Ours\r\n"), None)
    assert [item.data["title"] for item in found.items] == ["Ours"]
    assert "sample-forge" in found.problems[0][1]


def test_a_file_without_the_columns_is_an_error(tmp_path):
    with pytest.raises(ValueError, match="title or reference"):
        csv_import.collect(brand(tmp_path, "colour\r\nblue\r\n"), None)


def test_the_settings_need_a_file_and_no_addresses(tmp_path):
    with pytest.raises(config.ConfigError, match="file"):
        settings(tmp_path, "csv", "", start=None)
    with pytest.raises(config.ConfigError, match="start_urls"):
        settings(tmp_path, "csv", 'file = "watches.csv"\n')


def test_a_csv_run_needs_a_source_row_and_asks_nothing(tmp_path):
    fake = FakePayload()
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    fake.seed("sources", [{"id": 3, "name": "Sample source", "url": "file supplied by the brand"}])
    client = PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)
    outcome = runner.run(brand(tmp_path), client=client, runs_dir=tmp_path / "runs", now=lambda: "2026-12-23T10:00:00.000Z")
    assert outcome.status == "pending_approval" and outcome.requested == []
    assert outcome.diff["create"] == ["sample-atelier-sa-1", "sample-atelier-sa-2"]
