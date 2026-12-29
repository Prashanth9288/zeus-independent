"""A-5.10: two saved snapshots of a made-up brand a month apart."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
from fake_payload import FakePayload

from zi_importers import config, monthly, runner
from zi_importers.common.payload_client import PayloadClient, PayloadError

SITE = Path(__file__).resolve().parent / "samples" / "site"
SAMPLE = Path(__file__).resolve().parents[2] / "configs" / "sample-atelier.toml"


def server():
    fake = FakePayload()
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    fake.seed("sources", [{"id": 3, "name": "Sample Atelier site", "url": "https://www.sample-atelier.example.com"}])
    return fake


def client(fake):
    return PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)


def first_month(fake, tmp_path):
    outcome = runner.run(config.load_config(SAMPLE), client=client(fake), saved=SITE, runs_dir=tmp_path / "runs",
                         now=lambda: "2026-12-01T00:00:00.000Z")
    fake.collections["import-runs"][-1]["status"] = "approved"
    runner.apply_run(outcome.run_id, client=client(fake), runs_dir=tmp_path / "runs", now=lambda: "2026-12-01T00:00:00.000Z")


def later_snapshot(tmp_path):
    """A month later: SA-2 has a new case size, SA-3 is gone and SA-4 is new."""
    root = tmp_path / "snapshots" / "sample-atelier"
    shutil.copytree(SITE, root)
    (root / "two.html").write_text((SITE / "two.html").read_text(encoding="utf-8").replace("38 mm", "39 mm"),
                                   encoding="utf-8")
    listing = (SITE / "list2.html").read_text(encoding="utf-8").replace("/watches/three", "/watches/four")
    (root / "list2.html").write_text(listing, encoding="utf-8")
    four = (SITE / "three.html").read_text(encoding="utf-8").replace("SA-3", "SA-4").replace("Three", "Four")
    (root / "four.html").write_text(four, encoding="utf-8")
    pages = json.loads((root / "pages.json").read_text(encoding="utf-8"))
    pages["https://www.sample-atelier.example.com/watches/four"] = "four.html"
    (root / "pages.json").write_text(json.dumps(pages), encoding="utf-8")
    return tmp_path / "snapshots"


def configs(tmp_path):
    folder = tmp_path / "configs"
    folder.mkdir()
    shutil.copy(SAMPLE, folder / SAMPLE.name)
    (folder / "market.toml").write_text("live_allowed = false\n", encoding="utf-8")  # not a brand
    return folder


def check(fake, tmp_path, saved):
    return monthly.check(configs(tmp_path), client=client(fake), runs_dir=tmp_path / "runs",
                         reports_dir=tmp_path / "monthly", saved=saved, now=lambda: "2027-01-01T00:00:00.000Z")


def test_new_discontinued_and_changed_watches_are_flagged(tmp_path):
    fake = server()
    first_month(fake, tmp_path)
    report, code = check(fake, tmp_path, later_snapshot(tmp_path))
    (brand,) = report["brands"]
    assert code == 0 and brand["brand"] == "sample-atelier" and brand["status"] == "pending_approval"
    assert brand["new"] == ["sample-atelier-sa-4"]
    assert brand["discontinued"] == ["sample-atelier-sa-3"]
    assert brand["changed"] == [{"handle": "sample-atelier-sa-2", "specs": {"caseDiameterMm": {"from": 38, "to": 39}}}]
    assert json.loads((tmp_path / "monthly" / "2027-01.json").read_text(encoding="utf-8")) == report
    assert len(fake.docs("watches")) == 3  # flagged for review, not written


def test_a_quiet_month_flags_nothing(tmp_path):
    fake = server()
    first_month(fake, tmp_path)
    saved = tmp_path / "snapshots"
    shutil.copytree(SITE, saved / "sample-atelier")
    report, code = check(fake, tmp_path, saved)
    assert report["brands"][0]["status"] == "applied" and code == 0
    assert not report["brands"][0]["new"] and not report["brands"][0]["changed"]


def test_a_blocked_brand_is_named_and_the_exit_code_says_so(tmp_path):
    fake = server()
    saved = later_snapshot(tmp_path)
    shutil.copy(SITE.parent / "bot_check_cloudflare.html", saved / "sample-atelier" / "one.html")
    report, code = check(fake, tmp_path, saved)
    assert report["brands"][0]["status"] == "blocked" and report["needs_owner_data"] == ["sample-atelier"] and code == 3


@pytest.mark.parametrize("error", [PayloadError("Payload answered 500"), KeyError("a made-up slip")])
def test_an_error_in_one_brand_does_not_stop_the_others(tmp_path, monkeypatch, error):
    # Issue 95, point 13: the month's report was never written.
    fake, real = server(), runner.run

    def run(brand, **options):
        if brand.brand == "another-atelier":
            raise error
        return real(brand, **options)

    monkeypatch.setattr(runner, "run", run)
    folder = configs(tmp_path)
    text = SAMPLE.read_text(encoding="utf-8").replace('brand = "sample-atelier"', 'brand = "another-atelier"')
    (folder / "another-atelier.toml").write_text(text, encoding="utf-8")
    (folder / "odd-setting.toml").write_text(text.replace('credit = "Sample Atelier"', "hosts = 5"), encoding="utf-8")
    report, code = monthly.check(folder, client=client(fake), runs_dir=tmp_path / "runs", reports_dir=tmp_path / "monthly",
                                 saved=later_snapshot(tmp_path), now=lambda: "2027-01-01T00:00:00.000Z")
    assert [(b["brand"], b["status"]) for b in report["brands"]] == [
        ("another-atelier", "failed"), ("odd-setting", "failed"), ("sample-atelier", "pending_approval")]
    assert str(error) in report["brands"][0]["message"] and report["brands"][0]["run_id"] is None and code == 1
    assert (tmp_path / "monthly" / "2027-01.json").is_file()
