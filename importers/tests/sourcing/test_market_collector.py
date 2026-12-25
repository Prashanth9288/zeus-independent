"""A-5.2: the listing collector, on saved pages only. Dealers, prices and watches are made up."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from zi_importers.market import collect

SAVED = Path(__file__).resolve().parent / "samples" / "market"
CONFIG = SAVED / "market.toml"
BASE = "https://www.everywatch.example.com"


def item(handle="sa-one", reference="SA-1", **more):
    return {"handle": handle, "brand": "sample-atelier", "reference": reference, "modelKey": None, "scope": "reference",
            **more}


def run(tmp_path, *items, extra=(), saved=True):
    queue, results = tmp_path / "queue.jsonl", tmp_path / "results.jsonl"
    queue.write_text("".join(json.dumps(entry) + "\n" for entry in items), encoding="utf-8")
    argv = ["--queue", str(queue), "--results", str(results), "--config", str(CONFIG), *extra]
    code = collect.main(argv + (["--saved", str(SAVED)] if saved else []))
    lines = results.read_text(encoding="utf-8").splitlines() if results.exists() else []
    return code, [json.loads(line) for line in lines]


def test_only_direct_matches_are_read_in_the_engines_listing_shape(tmp_path):
    code, (line,) = run(tmp_path, item())
    assert code == 0 and line["status"] == "ok" and line["handle"] == "sa-one" and line["scope"] == "reference"
    first, second = line["listings"]
    assert first == {"reference": "SA-1", "modelKey": None, "priceUsd": 12500, "shownRetailUsd": 9000,
                     "url": f"{BASE}/listing/1", "seenOn": line["lookedUpOn"]}
    assert second["priceUsd"] == 13900 and second["shownRetailUsd"] is None
    assert line["dropped"] == {"placeholder": 1, "not_usd": 1, "no_link": 1}


def test_nothing_listed_is_no_data_and_a_page_without_the_section_is_a_failure(tmp_path):
    code, lines = run(tmp_path, item("a", "SA-2"), item("b", "SA-3"))
    assert [(line["handle"], line["status"], line["listings"]) for line in lines] == [("a", "no_data", []), ("b", "failed", [])]
    assert "Direct Matches" in lines[1]["reason"] and code == 1


def test_a_human_check_stops_the_run_at_once(tmp_path):
    code, lines = run(tmp_path, item("a", "SA-4"), item("b", "SA-1"))
    assert code == 3
    assert [(line["handle"], line["status"]) for line in lines] == [("a", "blocked")]
    assert lines[0]["reason"].startswith("human_check")


def test_the_cap_limits_the_lookups(tmp_path):
    code, lines = run(tmp_path, item("a"), item("b", "SA-2"), extra=["--cap", "1"])
    assert code == 0 and [line["handle"] for line in lines] == ["a"]


def test_a_watch_already_looked_up_today_is_not_asked_again(tmp_path):
    run(tmp_path, item("a"))
    code, lines = run(tmp_path, item("a"), item("b", "SA-2"))
    assert code == 0 and [line["handle"] for line in lines] == ["a", "b"]


def test_a_model_listing_carries_the_watch_model_key_only_when_it_names_the_model(tmp_path):
    entry = item("j", None, scope="model", modelKey="line--chronometre-bleu", modelName="Chronometre Bleu")
    _, (line,) = run(tmp_path, entry)
    assert [listing["modelKey"] for listing in line["listings"]] == ["line--chronometre-bleu", None]


@pytest.mark.parametrize("entry", [item(reference=None), item(scope="model"), item(brand="oris")])
def test_a_queue_item_that_cannot_be_looked_up_asks_nothing(tmp_path, entry):
    code, lines = run(tmp_path, entry)
    assert lines[0]["status"] == "failed" and lines[0]["listings"] == [] and code == 1


def test_without_the_owners_yes_nothing_live_is_asked(tmp_path, capsys):
    code, lines = run(tmp_path, item(), saved=False)
    assert code == 1 and lines == [] and "AP-37" in capsys.readouterr().err


def test_the_committed_settings_do_not_allow_live_lookups():
    settings = collect.load_config(Path(__file__).resolve().parents[2] / "configs" / "market.toml")
    assert settings.live_allowed is False and settings.cap <= 40


def test_the_result_lines_are_readable_by_the_engine_type():
    types = (Path(__file__).resolve().parents[3] / "src" / "domain" / "market-note" / "types.ts").read_text(encoding="utf-8")
    listing = types[types.index("export type Listing"):types.index("export type MarketNoteWatch")]
    for key in ("reference", "modelKey", "priceUsd", "shownRetailUsd", "url", "seenOn"):
        assert f"{key}" in listing
