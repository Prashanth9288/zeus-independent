"""A-5.2: the listing collector, on saved pages only. Dealers, prices and watches are made up.

The queue and the delivery are the shapes of Person B's two routes (B-5.2, team/contracts/data-model.md "Market lookups").
``samples/market/delivery.json`` is what the collector must write for ``queue.json``; the database test
tests/integration/refresh-timing.int.test.ts hands the same file to the real writer.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from fake_payload import FakePayload, Reply

from zi_importers.common.payload_client import PayloadClient
from zi_importers.market import collect

SAVED = Path(__file__).resolve().parent / "samples" / "market"
CONFIG = SAVED / "market.toml"
SRC = Path(__file__).resolve().parents[3] / "src"
BASE = "https://www.everywatch.example.com"
DAY = "2026-12-01"


def item(watch="sa-one", reference="SA-1", **more):
    return {"watchId": 1, "watch": watch, "brand": "sample-atelier", "reference": reference, "modelKey": None, "due": "new",
            **more}


def reply(*items, **more):
    return {"ok": True, "date": DAY, "blocked": False, "exhausted": [], "items": list(items), **more}


def lookups(tmp_path):
    path = tmp_path / "out" / f"{DAY}-lookups.jsonl"
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()] if path.exists() else []


def deliveries(tmp_path):
    return [json.loads(path.read_text(encoding="utf-8")) for path in sorted((tmp_path / "out").glob(f"{DAY}-delivery-*.json"))]


def run(tmp_path, *items, extra=(), saved=True, queue=None):
    path = tmp_path / "queue.json"
    path.write_text(json.dumps(queue or reply(*items)), encoding="utf-8")
    argv = ["--queue", str(path), "--out", str(tmp_path / "out"), "--config", str(CONFIG), *extra]
    code = collect.main(argv + (["--saved", str(SAVED)] if saved else []))
    return code, lookups(tmp_path)


def test_only_direct_matches_are_read_in_the_engines_listing_shape(tmp_path):
    code, (line,) = run(tmp_path, item())
    assert code == 0 and line["status"] == "ok" and line["watch"] == "sa-one"
    first, second = line["listings"]
    assert first == {"reference": "SA-1", "modelKey": None, "priceUsd": 12500, "shownRetailUsd": 9000,
                     "url": f"{BASE}/listing/1", "seenOn": DAY}
    assert second["priceUsd"] == 13900 and second["shownRetailUsd"] is None
    assert line["dropped"] == {"placeholder": 1, "not_usd": 1, "no_link": 1}


def test_a_whole_day_gives_the_agreed_delivery(tmp_path):
    code, lines = run(tmp_path, queue=json.loads((SAVED / "queue.json").read_text(encoding="utf-8")))
    assert code == 3
    # The page without the section is not "no data": it stays out, so the watch is taken again.
    assert [(line["watch"], line["status"]) for line in lines] == [
        ("sa-one", "ok"), ("sa-two", "no_data"), ("sa-three", "failed"), ("model-one", "ok"), ("sa-four", "blocked")]
    (sent,) = deliveries(tmp_path)
    expected = json.loads((SAVED / "delivery.json").read_text(encoding="utf-8"))
    assert sent["blocked"].pop("reason").startswith(expected["blocked"].pop("reason"))
    assert sent == expected


def test_nothing_listed_is_no_data_and_a_page_without_the_section_is_a_failure(tmp_path):
    code, lines = run(tmp_path, item("a", "SA-2"), item("b", "SA-3"))
    assert [(line["watch"], line["status"], line["listings"]) for line in lines] == [("a", "no_data", []), ("b", "failed", [])]
    assert "Direct Matches" in lines[1]["reason"] and code == 1
    assert deliveries(tmp_path) == [{"date": DAY, "lines": [{"watch": "a", "listings": []}], "blocked": None}]


def test_a_human_check_stops_the_run_at_once(tmp_path):
    code, lines = run(tmp_path, item("a", "SA-4"), item("b", "SA-1"))
    assert code == 3
    assert [(line["watch"], line["status"]) for line in lines] == [("a", "blocked")]
    assert lines[0]["reason"].startswith("human_check")


def test_after_a_human_check_nothing_more_is_asked_that_day(tmp_path):
    run(tmp_path, item("a", "SA-4"), item("b", "SA-1"))
    code, lines = run(tmp_path, item("b", "SA-1"))
    assert code == 3 and [line["watch"] for line in lines] == ["a"]


def test_the_cap_limits_the_lookups(tmp_path):
    code, lines = run(tmp_path, item("a"), item("b", "SA-2"), extra=["--cap", "1"])
    assert code == 0 and [line["watch"] for line in lines] == ["a"]


def test_a_watch_already_looked_up_today_is_not_asked_again_but_is_delivered_again(tmp_path):
    run(tmp_path, item("a"))
    code, lines = run(tmp_path, item("a"), item("b", "SA-2"))
    assert code == 0 and [line["watch"] for line in lines] == ["a", "b"]
    assert [line["watch"] for line in deliveries(tmp_path)[0]["lines"]] == ["a", "b"]


def test_a_model_listing_carries_the_watch_model_key_only_when_it_names_the_model(tmp_path):
    _, (line,) = run(tmp_path, item("j", None, brand="f-p-journe", modelKey="line--chronometre-bleu"))
    assert [listing["modelKey"] for listing in line["listings"]] == ["line--chronometre-bleu", None]


@pytest.mark.parametrize("entry", [item(reference=None), item(brand="f-p-journe"), item(brand="oris"),
                                   item(brand="f-p-journe", modelKey="line--")])
def test_a_queue_item_that_cannot_be_looked_up_asks_nothing(tmp_path, entry):
    code, lines = run(tmp_path, entry)
    assert lines[0]["status"] == "failed" and lines[0]["listings"] == [] and code == 1
    assert deliveries(tmp_path) == []


def test_without_the_owners_yes_nothing_live_is_asked(tmp_path, capsys):
    code, lines = run(tmp_path, item(), saved=False)
    assert code == 1 and lines == [] and "AP-37" in capsys.readouterr().err


@pytest.mark.parametrize("bad", [{"date": "today"}, {"date": "../../x"}, {"items": None}, {"items": ["x"]},
                                 {"items": [{"brand": "b"}]}])
def test_a_reply_that_is_not_a_queue_is_refused(tmp_path, bad, capsys):
    code, lines = run(tmp_path, queue={**reply(item()), **bad})
    assert code == 1 and lines == [] and "not the market queue" in capsys.readouterr().err


def test_the_committed_settings_do_not_allow_live_lookups():
    settings = collect.load_config(Path(__file__).resolve().parents[2] / "configs" / "market.toml")
    assert settings.live_allowed is False and settings.cap <= 40


# --- the limits of Person B's route ------------------------------------------------------------------------------------


def test_the_limits_are_the_routes_own():
    results, schedule, handler, rules = (
        (SRC / path).read_text(encoding="utf-8")
        for path in ("server/market/results.ts", "server/market/schedule.ts", "server/market/handle-market.ts",
                     "domain/market-note/rules.ts"))

    def number(text, name):
        return int(re.search(rf"{name} = ([\d_]+)", text)[1].replace("_", ""))

    assert collect.MAX_LISTINGS == number(results, "MAX_LISTINGS_PER_LINE")
    assert collect.MAX_PRICE == number(results, "MAX_LISTING_PRICE_USD")
    assert collect.MAX_LINES == number(schedule, "DAILY_QUOTA")
    assert "MAX_RESULTS_BYTES = 1024 * 1024" in handler and collect.MAX_BYTES < 1024 * 1024
    assert list(collect.MODEL_BRANDS) == re.findall(r"'([^']+)'", re.search(r"MODEL_CODE_BRANDS[^=]*= \[(.*?)\]", rules)[1])


def test_the_delivery_has_only_the_fields_the_route_reads():
    text = (SRC / "server" / "market" / "results.ts").read_text(encoding="utf-8")
    keys = re.findall(r"'(\w+)'", re.search(r"LISTING_KEYS = \[(.*?)\]", text)[1])
    delivery = json.loads((SAVED / "delivery.json").read_text(encoding="utf-8"))
    assert sorted(delivery) == ["blocked", "date", "lines"] and sorted(delivery["blocked"]) == ["reason", "watch"]
    for line in delivery["lines"]:
        assert sorted(line) == ["listings", "watch"]
        assert all(sorted(listing) == sorted(keys) for listing in line["listings"])


def test_a_big_day_goes_in_several_deliveries_and_the_block_in_the_last():
    listing = {"reference": "R", "modelKey": None, "priceUsd": 1, "shownRetailUsd": None, "url": "https://a.example/" + "x" * 900,
               "seenOn": DAY}
    lines = [{"watch": f"w{n}", "status": "ok", "listings": [listing] * 200} for n in range(12)]
    lines.append({"watch": "stop", "status": "blocked", "listings": [], "reason": "r" * 900})
    parts = collect.deliveries(DAY, lines)
    assert len(parts) > 1 and [line["watch"] for part in parts for line in part["lines"]] == [f"w{n}" for n in range(12)]
    assert all(len(json.dumps(part).encode()) <= collect.MAX_BYTES for part in parts)
    assert [part["blocked"] for part in parts[:-1]] == [None] * (len(parts) - 1)
    assert parts[-1]["blocked"] == {"watch": "stop", "reason": "r" * 500}
    assert [len(part["lines"]) for part in collect.deliveries(DAY, [{**lines[0], "watch": str(n), "listings": []} for n in range(41)])] == [40, 1]


@pytest.mark.parametrize(("text", "amount"), [
    ("$12,000", 12000), ("US$12,000", 12000), ("12,000 USD", 12000), ("$12,000 or best offer", 12000),
    ("$12,000 CAD", None), ("$12,000 (AUD)", None), ("$12,000 Canadian", None), ("C$12,000 / 9,000 USD", None),
    ("$12,000 / \u20ac11,000", None), ("12,000 USD (HK$ 94,000)", None), ("$12,000CAD", None),
    ("$240,000 Mexican pesos", None), ("$240,000 pesos", None), ("$12,000 / 1,000,000 rupees", None),
    ("$12,000 or 86,000 yuan", None), ("$12,000 / TRY 420,000", None), ("$12,000 / TRY420,000", None),
    ("$12,000 ENTRY PRICE", 12000), ("$12,000, ANY COUNTRY", 12000), ("$12,000, try me", 12000),
])
def test_a_price_that_names_another_currency_is_not_in_dollars(text, amount):
    # Issue 95, point 15; issue 142, point F4.
    assert collect._usd(text) == amount


def test_listings_past_the_routes_limits_are_left_out(tmp_path):
    row = '<article class="listing"><a class="listing-link" href="/l/{n}">x</a><span class="price">{price} USD</span></article>'
    page = '<section class="direct-matches">' + row.format(n="big", price="100,000,001") + "".join(
        row.format(n=n, price="5,000") for n in range(205)) + "</section>"
    found, dropped = collect.parse_listings(page, BASE, item(), collect.load_config(CONFIG), DAY)
    assert len(found) == 200 and dropped == {"price_too_high": 1, "too_many": 5}


# --- with the site -----------------------------------------------------------------------------------------------------


@pytest.fixture
def site(monkeypatch):
    fake = FakePayload()
    address = {"url": "http://localhost:3000"}
    monkeypatch.setattr(PayloadClient, "from_env", classmethod(
        lambda cls, **options: cls(address["url"], "test-key", transport=fake, sleep=lambda _: None)))
    fake.address, fake.sent = address, []
    fake.routes["market/queue"] = lambda data: (200, reply(item("a"), item("b", "SA-2")))

    def results(data):
        fake.sent.append(data)
        return 200, {"ok": True, "date": DAY, "looked": len(data["lines"]), "notes": 1, "nothingWritten": 1, "ignored": [],
                     "failed": [], "blocked": data["blocked"] is not None}

    fake.routes["market/results"] = results
    return fake


def with_site(tmp_path, *extra):
    return collect.main(["--site", "--out", str(tmp_path / "out"), "--config", str(CONFIG), "--saved", str(SAVED), *extra])


def test_the_site_gives_the_queue_and_gets_the_delivery(tmp_path, site, capsys):
    assert with_site(tmp_path) == 0
    assert site.sent == deliveries(tmp_path) and [line["watch"] for line in site.sent[0]["lines"]] == ["a", "b"]
    assert "2 looked up, 1 notes" in capsys.readouterr().out


def test_a_day_the_site_has_stopped_asks_nothing(tmp_path, site, capsys):
    site.routes["market/queue"] = lambda data: (200, reply(blocked=True))
    assert with_site(tmp_path) == 0 and site.sent == [] and lookups(tmp_path) == []
    assert "tomorrow" in capsys.readouterr().out


def test_a_delivery_the_site_refuses_is_an_error_and_the_next_run_sends_it_without_asking_again(tmp_path, site, capsys):
    works = site.routes["market/results"]
    site.routes["market/results"] = lambda data: (400, {"ok": False, "error": "lines must be a list."})
    assert with_site(tmp_path) == 1 and "lines must be a list." in capsys.readouterr().err
    before = lookups(tmp_path)
    site.routes["market/results"] = works
    assert with_site(tmp_path) == 0 and lookups(tmp_path) == before and len(site.sent) == 1


def test_a_lost_connection_is_tried_again(tmp_path, site):
    site.script = [Reply(503)]
    assert with_site(tmp_path) == 0 and len(site.sent) == 1


def test_a_watch_the_site_could_not_save_is_named(tmp_path, site, capsys):
    site.routes["market/results"] = lambda data: (200, {"ok": True, "looked": 1, "notes": 0, "failed": ["b"], "ignored": []})
    assert with_site(tmp_path) == 1 and "b" in capsys.readouterr().err


def test_saved_pages_are_never_handed_to_a_site_elsewhere(tmp_path, site, capsys):
    site.address["url"] = "https://zi.example.com"
    assert with_site(tmp_path) == 1 and site.requests == [] and "this computer" in capsys.readouterr().err
