"""A-5.1: the runner, on saved pages of a made-up brand and the FakePayload double. Nothing touches the network."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
from fake_payload import FakePayload

from zi_importers import config, runner
from zi_importers.common.payload_client import PayloadClient

SITE = Path(__file__).resolve().parent / "samples" / "site"
SAMPLE = Path(__file__).resolve().parents[2] / "configs" / "sample-atelier.toml"
BASE = "https://www.sample-atelier.example.com"
NOW = "2026-12-23T10:00:00.000Z"


def server(*, brand=True, source=True):
    fake = FakePayload()
    if brand:
        fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    if source:
        fake.seed("sources", [{"id": 3, "name": "Sample Atelier site", "url": BASE, "dailyLimit": 100}])
    return fake


def client(fake):
    return PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)


def site(tmp_path, **replace):
    """A copy of the saved site, with named files swapped for new text."""
    root = tmp_path / "site"
    shutil.copytree(SITE, root, dirs_exist_ok=True)
    for name, text in replace.items():
        (root / f"{name}.html").write_text(text, encoding="utf-8")
    return root


def go(fake, tmp_path, saved=SITE, **options):
    return runner.run(config.load_config(SAMPLE), client=client(fake), saved=saved, runs_dir=tmp_path / "runs",
                      now=NOW, **options)


def approve(fake, run_id):
    next(row for row in fake.collections["import-runs"] if row["id"] == run_id)["status"] = "approved"


def apply(fake, tmp_path, run_id):
    return runner.apply_run(run_id, client=client(fake), runs_dir=tmp_path / "runs", now=NOW)


def run_row(fake):
    return fake.docs("import-runs")[-1]


def files(outcome):
    return {path.name: path.read_bytes() for path in sorted(outcome.folder.iterdir()) if path.name != "result.json"}


def records(outcome):
    return [json.loads(line) for line in (outcome.folder / "records.jsonl").read_text(encoding="utf-8").splitlines()]


# --- collecting --------------------------------------------------------------------------------------------------------


def test_a_new_brand_run_waits_for_approval_and_writes_no_watch(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    assert (outcome.status, outcome.exit_code) == ("pending_approval", 0)
    row = run_row(fake)
    assert (row["brand"], row["source"], row["status"]) == (7, 3, "pending_approval")
    assert row["startedAt"] == NOW and row["finishedAt"] == NOW
    assert row["diff"]["create"] == ["sample-atelier-sa-1", "sample-atelier-sa-2", "sample-atelier-sa-3"]
    assert fake.docs("watches") == []


def test_the_records_follow_the_field_map_and_never_copy_the_sales_text(tmp_path):
    first = records(go(server(), tmp_path))[0]
    assert first["title"] == "Sample One" and first["reference"] == "SA-1"
    assert first["case_diameter_mm"] == 40.5 and first["power_reserve_h"] == 70
    assert first["retail_price_original"] == 12500 and first["retail_currency"] == "CHF"
    assert first["retail_source_url"] == first["source_url"] == f"{BASE}/watches/one"
    assert first["collection"] == "Sample Line" and first["images"] == []
    assert "shopify_source" not in first and "source_handle" not in first
    assert "sales text" not in json.dumps(first)


def test_photo_addresses_are_only_listed_and_not_cleared(tmp_path):
    outcome = go(server(), tmp_path)
    photos = [json.loads(line) for line in (outcome.folder / "photos.jsonl").read_text(encoding="utf-8").splitlines()]
    assert photos[0] == {"handle": "sample-atelier-sa-1", "url": f"{BASE}/media/SA-1.jpg", "credit": "Sample Atelier",
                         "source_url": f"{BASE}/watches/one", "permission": "not_cleared", "position": 0}


def test_a_second_run_on_the_same_pages_gives_identical_files(tmp_path):
    fake = server()
    assert files(go(fake, tmp_path)) == files(go(fake, tmp_path))


def test_a_page_on_another_site_is_never_asked_for(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    assert all(url.startswith(BASE + "/") for url in outcome.requested)
    assert f"{BASE}/robots.txt" in outcome.requested


def test_a_bot_check_stops_the_run_with_exit_3(tmp_path):
    check = (SITE.parent / "bot_check_cloudflare.html").read_text(encoding="utf-8")
    fake = server()
    outcome = go(fake, tmp_path, saved=site(tmp_path, two=check))
    assert (outcome.status, outcome.exit_code) == ("blocked", 3)
    assert run_row(fake)["status"] == "blocked" and fake.docs("watches") == []
    result = json.loads((outcome.folder / "result.json").read_text(encoding="utf-8"))
    assert result["needs_owner_data"] is True and result["brand"] == "sample-atelier"
    assert outcome.requested[-1] == f"{BASE}/watches/two"  # nothing was asked after the check


def test_a_page_that_cannot_be_read_is_listed_and_nothing_is_called_missing(tmp_path):
    fake = server()
    fake.seed("watches", [{"handle": "gone", "brand": 7, "reference": "SA-9", "importHash": "x"}])
    root = site(tmp_path)
    (root / "three.html").unlink()
    outcome = go(fake, tmp_path, saved=root)
    assert outcome.status == "pending_approval"
    assert outcome.diff["create"] == ["sample-atelier-sa-1", "sample-atelier-sa-2"] and outcome.diff["missing"] == []
    assert "unreadable_page" in (outcome.folder / "exceptions.csv").read_text(encoding="utf-8")


def test_a_watch_no_longer_on_the_site_is_reported_missing(tmp_path):
    fake = server()
    fake.seed("watches", [{"handle": "gone", "brand": 7, "reference": "SA-9", "importHash": "x"}])
    assert go(fake, tmp_path).diff["missing"] == ["gone"]
    assert len(fake.docs("watches")) == 1


def test_a_start_page_that_robots_forbid_fails_the_run(tmp_path):
    root = site(tmp_path)
    (root / "robots.txt").write_text("User-agent: *\nDisallow: /watches\n", encoding="utf-8")
    fake = server()
    outcome = go(fake, tmp_path, saved=root)
    assert (outcome.status, outcome.exit_code) == ("failed", 1)
    assert outcome.requested == [f"{BASE}/robots.txt"]


@pytest.mark.parametrize(("options", "reason"), [({"source": False}, "not a listed source"),
                                                 ({"brand": False}, "not loaded")])
def test_an_unlisted_source_or_unknown_brand_is_refused_before_any_page(tmp_path, options, reason):
    fake = server(**options)
    outcome = go(fake, tmp_path)
    assert (outcome.status, outcome.exit_code) == ("refused", 1)
    assert reason in outcome.message and outcome.requested == []
    assert fake.docs("import-runs") == []


def test_a_source_listed_for_another_site_is_refused(tmp_path):
    fake = server(source=False)
    fake.seed("sources", [{"id": 3, "name": "Sample Atelier site", "url": "https://other.example.com"}])
    assert go(fake, tmp_path).status == "refused"


# --- matching and approval ---------------------------------------------------------------------------------------------


def test_a_watch_already_here_is_matched_by_brand_and_reference(tmp_path):
    fake = server()
    fake.seed("watches", [{"id": 50, "handle": "old-shopify-name", "sourceHandle": "old-shopify-name", "brand": 7,
                           "reference": "sa 1", "title": "Sample One"}])
    outcome = go(fake, tmp_path)
    assert "sample-atelier-sa-1" not in outcome.diff["create"]
    assert [c["handle"] for c in outcome.diff["conflicts"]] == ["sample-atelier-sa-1"]  # typed in by hand


def test_two_watches_with_one_reference_are_a_conflict(tmp_path):
    fake = server()
    fake.seed("watches", [{"handle": "a", "brand": 7, "reference": "SA-1"}, {"handle": "b", "brand": 7, "reference": "SA1"}])
    outcome = go(fake, tmp_path)
    assert outcome.diff["conflicts"][0]["reason"] == "more than one watch has this reference"


def photo_lines(outcome):
    return [json.loads(line) for line in (outcome.folder / "photos.jsonl").read_text(encoding="utf-8").splitlines()]


def test_the_photos_of_a_matched_watch_name_that_watch(tmp_path):
    # Issue 95, point 4: the watch keeps its old handle, so a photo under the new one could never be recorded.
    fake = server()
    fake.seed("watches", [{"id": 50, "handle": "old-shopify-name", "brand": 7, "reference": "sa 1", "title": "Sample One"}])
    photos = photo_lines(go(fake, tmp_path))
    assert {p.get("watch") for p in photos if p["handle"] == "sample-atelier-sa-1"} == {"old-shopify-name"}
    assert all("watch" not in p for p in photos if p["handle"] != "sample-atelier-sa-1")


@pytest.mark.parametrize("already_here", [
    [{"handle": "a", "brand": 7, "reference": "SA-1"}, {"handle": "b", "brand": 7, "reference": "SA1"}],
    [{"handle": "sample-atelier-sa-1", "brand": 99, "reference": "XX-1"}],
], ids=["two watches with this reference", "a watch of another brand"])
def test_photos_without_one_sure_watch_are_not_listed_for_copying(tmp_path, already_here):
    fake = server()
    fake.seed("watches", already_here)
    photos = photo_lines(go(fake, tmp_path))
    assert photos and "sample-atelier-sa-1" not in {p["handle"] for p in photos}


def test_nothing_is_written_until_the_run_is_approved(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    refused = apply(fake, tmp_path, outcome.run_id)
    assert refused.status == "refused" and fake.docs("watches") == []


def test_an_approved_run_is_applied_and_the_next_run_is_applied_at_once(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    approve(fake, outcome.run_id)
    done = apply(fake, tmp_path, outcome.run_id)
    assert (done.status, done.exit_code) == ("applied", 0)
    assert [w["handle"] for w in fake.docs("watches")] == outcome.diff["create"]
    assert run_row(fake)["status"] == "applied"

    again = go(fake, tmp_path)
    assert again.status == "applied"
    assert again.diff["create"] == again.diff["update"] == again.diff["conflicts"] == []


def test_a_changed_value_is_shown_with_before_and_after(tmp_path):
    fake = server()
    first = go(fake, tmp_path)
    approve(fake, first.run_id)
    apply(fake, tmp_path, first.run_id)
    changed = (SITE / "two.html").read_text(encoding="utf-8").replace("38 mm", "39 mm")
    second = go(fake, tmp_path, saved=site(tmp_path, two=changed))
    assert second.status == "pending_approval"
    (update,) = second.diff["update"]
    assert update["changes"] == {"caseDiameterMm": {"from": 38, "to": 39}}


def test_a_run_whose_data_changed_since_approval_goes_back_for_approval(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    approve(fake, outcome.run_id)
    fake.seed("watches", [{"handle": "sample-atelier-sa-2", "brand": 7, "title": "Typed in"}])
    back = apply(fake, tmp_path, outcome.run_id)
    assert (back.status, back.exit_code) == ("pending_approval", 1)
    assert len(fake.docs("watches")) == 1
    assert run_row(fake)["diff"]["create"] == ["sample-atelier-sa-1", "sample-atelier-sa-3"]


def test_an_edited_records_file_is_not_applied(tmp_path):
    fake = server()
    outcome = go(fake, tmp_path)
    approve(fake, outcome.run_id)
    path = outcome.folder / "records.jsonl"
    path.write_text(path.read_text(encoding="utf-8").replace("Steel", "Gold"), encoding="utf-8")
    assert apply(fake, tmp_path, outcome.run_id).status == "refused"
    assert fake.docs("watches") == []


# --- the command -------------------------------------------------------------------------------------------------------


def test_the_command_runs_on_saved_pages(tmp_path, capsys):
    fake = server()
    code = runner.main(["--config", str(SAMPLE), "--saved", str(SITE), "--runs", str(tmp_path / "runs")],
                       client=client(fake))
    assert code == 0 and "pending_approval" in capsys.readouterr().out


def test_the_command_reports_bad_settings(tmp_path, capsys):
    bad = tmp_path / "bad.toml"
    bad.write_text("brand = 1", encoding="utf-8")
    assert runner.main(["--config", str(bad)], client=client(server())) == 1
    assert "stopped" in capsys.readouterr().err
