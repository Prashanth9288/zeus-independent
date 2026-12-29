"""A-1.15: the spot check of 100 loaded watches. Every watch, file and page here is made up; nothing is fetched."""

from __future__ import annotations

import json
from pathlib import Path

from zi_importers.common.http import PoliteFetcher, RawResponse
from zi_importers.common.throttle import Throttle
from zi_importers.migrate import spot_check

SITE = "https://made-up-shop.example.com"


def record(n: int, **more) -> dict:
    return {
        "handle": f"w{n:03}", "source_handle": f"w{n:03}", "shopify_source": "metaobject", "brand": "atelier",
        "shopify_visibility": "live", "title": f"Watch {n} & Co", "reference": f"R-{n}", "collection": "Line",
        "case_diameter_mm": 40.0, "source_url": f"https://atelier.example.com/{n}", "hold_reasons": [],
        "images": [{"url": f"https://cdn.example.com/{n}.jpg", "credit": "Atelier", "source_url": f"https://atelier.example.com/{n}"}],
        "value_history": [], "price_points": [],
        "estimate": {"low_usd": 1000, "high_usd": 2000, "date": "2026-10-01", "basis": "dealer_listings"},
        **more,
    }


def loaded(rec: dict) -> dict[str, list[dict]]:
    """The extract rows that a faithful load of one record gives."""
    handle = rec['handle']
    return {
        "watches": [{
            "handle": handle, "sourceHandle": rec["source_handle"], "brand": "atelier-new", "watchCollection": "Line",
            "shopifyVisibility": "live", "shopifySource": "metaobject", "title": rec["title"], "reference": rec["reference"],
            "caseDiameterMm": 40, "sourceUrl": rec["source_url"], "status": "draft", "editionType": "unknown",
            "audience": "unspecified", "productionStatus": "not_confirmed",
        }],
        "images": [{"watch": handle, "url": i["url"], "credit": i["credit"], "sourceUrl": i["source_url"]} for i in rec["images"]],
        "market-notes": [{"watch": handle, "lowUsd": 1000, "highUsd": 2000, "date": "2026-10-01T00:00:00.000Z",
                          "basis": "dealer_listings"}],
    }


def write(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def files(tmp_path: Path, records: list[dict], change=None) -> list[str]:
    extract = tmp_path / "extract"
    extract.mkdir(exist_ok=True)
    tables: dict[str, list[dict]] = {"watches": [], "images": [], "market-notes": []}
    for rec in records:
        for name, rows in loaded(rec).items():
            tables[name] += rows
    if change:
        change(tables)
    for name, rows in tables.items():
        write(extract / f"{name}.jsonl", rows)
    write(extract / "brands.jsonl", [{"handle": "atelier-new", "sourceHandle": "atelier", "status": "draft"}])
    write(tmp_path / "records.jsonl", records)
    return ["--records", str(tmp_path / "records.jsonl"), "--extract", str(extract), "--out", str(tmp_path / "out"),
            "--site", SITE]


def run(argv: list[str], fetcher: PoliteFetcher | None = None) -> tuple[int, list[str]]:
    said: list[str] = []
    return spot_check.main(argv, fetcher=fetcher, say=said.append), said


def results(tmp_path: Path) -> dict[str, list[str]]:
    lines = (tmp_path / "out" / "spot-check.jsonl").read_text(encoding="utf-8").splitlines()
    return {row["handle"]: row["differences"] for row in map(json.loads, lines)}


def test_a_faithful_load_matches_watch_for_watch(tmp_path: Path) -> None:
    code, said = run(files(tmp_path, [record(n) for n in range(5)]))
    assert code == 0, said
    assert set(map(tuple, results(tmp_path).values())) == {()}
    assert "5 of 5 watches match" in said[-1]


def test_it_checks_a_hundred_chosen_by_the_seed_and_lists_ten_for_the_owner(tmp_path: Path) -> None:
    argv = files(tmp_path, [record(n) for n in range(130)])
    run(argv)
    first = list(results(tmp_path))
    run(argv)
    assert list(results(tmp_path)) == first and len(first) == 100
    run([*argv, "--seed", "2"])
    assert list(results(tmp_path)) != first
    owner = (tmp_path / "out" / "for-the-owner.csv").read_text(encoding="utf-8").splitlines()
    assert owner[0] == "handle,title,old_page" and len(owner) == 11
    assert f"{SITE}/pages/zi-watch/" in owner[1]


def test_every_kind_of_difference_is_named(tmp_path: Path) -> None:
    def change(tables: dict) -> None:
        watches = tables["watches"]
        watches[0]["caseDiameterMm"] = 41
        watches[1]["status"] = "active"
        watches[2]["strap"] = "Leather"  # a value the export does not have
        watches[3]["brand"] = "someone-else"
        del watches[4]
        tables["images"] = [row for row in tables["images"] if row["watch"] != "w005"]
        tables["market-notes"][6]["highUsd"] = 2500

    code, said = run(files(tmp_path, [record(n) for n in range(8)], change))
    assert code == 1
    assert results(tmp_path) == {
        "w000": ["caseDiameterMm"], "w001": ["status"], "w002": ["strap"], "w003": ["brand"], "w004": ["not loaded"],
        "w005": ["photos"], "w006": ["estimate"], "w007": [],
    }
    assert "1 of 8 watches match" in said[-1]


def test_an_input_that_is_not_there_is_refused(tmp_path: Path) -> None:
    argv = files(tmp_path, [record(1)])
    (tmp_path / "extract" / "images.jsonl").unlink()
    code, said = run(argv)
    assert code == 2 and "images.jsonl" in said[-1]


class Web:
    def __init__(self, pages: dict[str, RawResponse]) -> None:
        self.pages, self.asked = pages, []

    def __call__(self, url, headers, timeout, max_bytes):
        self.asked.append(url)
        if url.endswith("/robots.txt"):
            return RawResponse(200, {}, b"User-agent: *\nDisallow: /cart\n")
        return self.pages.get(url, RawResponse(404, {}, b""))


class Clock:
    time = 1_800_000_000.0

    def now(self) -> float:
        return self.time

    def sleep(self, seconds: float) -> None:
        self.time += seconds


def page(title: str, code: str) -> RawResponse:
    return RawResponse(200, {"content-type": "text/html"}, f"<h1>{title}</h1><a>{code}</a>".encode())


def live(tmp_path: Path, pages: dict) -> tuple[int, list[str], Web]:
    web = Web({f"{SITE}/pages/zi-watch/{handle}": response for handle, response in pages.items()})
    fetcher = PoliteFetcher(throttle=Throttle(clock=Clock()), transport=web)
    code, said = run([*files(tmp_path, [record(1), record(2)]), "--live"], fetcher)
    return code, said, web


def test_without_live_no_page_is_asked(tmp_path: Path) -> None:
    web = Web({})
    run(files(tmp_path, [record(1)]), PoliteFetcher(throttle=Throttle(clock=Clock()), transport=web))
    assert web.asked == []


def test_the_live_page_must_show_the_title_and_the_enquiry_code(tmp_path: Path) -> None:
    code, _, _ = live(tmp_path, {"w001": page("Watch 1 &amp; Co", "ZI-w001"), "w002": page("Another watch", "ZI-w0022")})
    assert code == 1
    assert results(tmp_path) == {"w001": [], "w002": ["live title", "live enquiry code"]}


def test_a_refusal_by_the_site_stops_the_check(tmp_path: Path) -> None:
    code, said, web = live(tmp_path, {"w001": RawResponse(429, {}, b""), "w002": RawResponse(429, {}, b"")})
    assert code == 3 and any("Stopped" in line for line in said)
    assert len([url for url in web.asked if "zi-watch" in url]) == 1
