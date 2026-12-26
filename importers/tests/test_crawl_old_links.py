"""A-3.6: following every old address after go-live. The web here is made up; nothing is fetched."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from zi_importers.common.http import PoliteFetcher, RawResponse
from zi_importers.common.throttle import Throttle
from zi_importers.migrate import crawl_old_links as crawl

SITE = "https://made-up-shop.example.com"
OK = RawResponse(200, {"content-type": "text/html"}, b"<html>a watch</html>")


class Clock:
    def __init__(self) -> None:
        self.time = 1_800_000_000.0

    def now(self) -> float:
        return self.time

    def sleep(self, seconds: float) -> None:
        self.time += seconds


class Web:
    def __init__(self, pages: dict[str, RawResponse]) -> None:
        self.pages = pages
        self.asked: list[str] = []

    def __call__(self, url: str, headers, timeout: float, max_bytes: int) -> RawResponse:
        self.asked.append(url)
        if url.endswith("/robots.txt"):
            return self.pages.get(url, RawResponse(200, {}, b"User-agent: *\nDisallow: /cart\n"))
        return self.pages.get(url, RawResponse(404, {}, b"gone"))


def moved(to: str) -> RawResponse:
    return RawResponse(301, {"location": to}, b"")


def listed(tmp_path: Path, rows: list[tuple[str, str]]) -> Path:
    path = tmp_path / "redirects.csv"
    path.write_text("path,target,kind,fallback\n" + "".join(f"{p},{t},watch,\n" for p, t in rows), encoding="utf-8")
    return path


def run(tmp_path: Path, web: Web, rows: list[tuple[str, str]], *extra: str, limit: int = 500, clock: Clock | None = None):
    clock = clock or Clock()
    fetcher = PoliteFetcher(throttle=Throttle(clock=clock, daily_limit=limit), transport=web, cache_dir=None)
    said: list[str] = []
    argv = ["--list", str(listed(tmp_path, rows)), "--site", SITE, "--report", str(tmp_path / "report.jsonl"), *extra]
    return crawl.main(argv, fetcher=fetcher, say=said.append), said


def report(tmp_path: Path) -> dict[str, str]:
    lines = (tmp_path / "report.jsonl").read_text(encoding="utf-8").splitlines()
    return {row["path"]: row["result"] for row in map(json.loads, lines)}


ROWS = [
    ("/pages/zi-brand/atelier", "/apps/zi/brands/atelier"),
    ("/pages/zi-watch/one", "/apps/zi/brands/atelier/one"),
]


def good_web() -> Web:
    return Web(
        {
            f"{SITE}/pages/zi-brand/atelier": moved("/apps/zi/brands/atelier"),
            f"{SITE}/apps/zi/brands/atelier": OK,
            f"{SITE}/pages/zi-watch/one": moved("/apps/zi/brands/atelier/one/"),
            f"{SITE}/apps/zi/brands/atelier/one/": OK,
        }
    )


def test_every_address_that_lands_on_its_new_page_is_ok(tmp_path: Path) -> None:
    code, said = run(tmp_path, good_web(), ROWS)
    assert code == 0
    assert report(tmp_path) == {path: "ok" for path, _ in ROWS}
    assert "2 addresses: 2 ok" in said[-1]


def test_a_missing_page_and_a_wrong_landing_are_findings(tmp_path: Path) -> None:
    web = good_web()
    del web.pages[f"{SITE}/apps/zi/brands/atelier"]
    web.pages[f"{SITE}/pages/zi-watch/one"] = moved("/")
    web.pages[f"{SITE}/"] = OK
    code, said = run(tmp_path, web, ROWS)
    assert code == 1
    assert report(tmp_path) == {"/pages/zi-brand/atelier": "not_found", "/pages/zi-watch/one": "wrong_target"}
    assert any("/pages/zi-brand/atelier" in line for line in said)


def test_an_address_robots_txt_disallows_is_not_fetched(tmp_path: Path) -> None:
    web = good_web()
    web.pages[f"{SITE}/robots.txt"] = RawResponse(200, {}, b"User-agent: *\nDisallow: /pages/\n")
    code, _ = run(tmp_path, web, ROWS)
    assert code == 1
    assert set(report(tmp_path).values()) == {"robots"}
    assert web.asked == [f"{SITE}/robots.txt"]


def test_it_stops_at_once_when_the_site_refuses_us(tmp_path: Path) -> None:
    web = good_web()
    web.pages[f"{SITE}/pages/zi-brand/atelier"] = RawResponse(429, {}, b"")
    code, said = run(tmp_path, web, ROWS)
    assert code == 3
    assert f"{SITE}/pages/zi-watch/one" not in web.asked
    assert any("stopped" in line.lower() for line in said)


def test_the_next_run_goes_on_after_the_daily_limit_and_asks_again_only_what_was_not_ok(tmp_path: Path) -> None:
    web = good_web()
    code, said = run(tmp_path, web, ROWS, limit=3)  # robots.txt, the old address, the new one
    assert code == 3
    assert report(tmp_path) == {"/pages/zi-brand/atelier": "ok"}
    assert any("daily limit" in line for line in said)

    again = good_web()
    code, _ = run(tmp_path, again, ROWS)
    assert code == 0
    assert f"{SITE}/pages/zi-brand/atelier" not in again.asked
    assert report(tmp_path) == {path: "ok" for path, _ in ROWS}


def test_a_list_that_points_elsewhere_is_refused(tmp_path: Path) -> None:
    web = good_web()
    code, said = run(tmp_path, web, [("/pages/zi-brand/x", "https://elsewhere.example.com/")])
    assert code == 2
    assert web.asked == []
    assert any("line 2" in line for line in said)


@pytest.mark.parametrize("site", ["http://made-up-shop.example.com", "made-up-shop.example.com", f"{SITE}/path"])
def test_the_site_is_a_plain_https_address(tmp_path: Path, site: str) -> None:
    web = good_web()
    fetcher = PoliteFetcher(throttle=Throttle(clock=Clock()), transport=web)
    argv = ["--list", str(listed(tmp_path, ROWS)), "--site", site, "--report", str(tmp_path / "report.jsonl")]
    assert crawl.main(argv, fetcher=fetcher, say=lambda _: None) == 2
    assert web.asked == []


def test_it_writes_a_sample_of_old_zx_links_to_try_in_a_browser(tmp_path: Path) -> None:
    extract = tmp_path / "extract"
    extract.mkdir()
    (extract / "brands.jsonl").write_text(
        json.dumps({"handle": "atelier-new", "sourceHandle": "atelier", "status": "active"}) + "\n", encoding="utf-8"
    )
    watches = [
        {"handle": f"w{n}", "sourceHandle": f"w{n}", "status": "active", "brand": "atelier-new", "shopifySource": "theme_file"}
        for n in range(40)
    ]
    watches.append({"handle": "own", "sourceHandle": "own", "status": "active", "brand": "atelier-new", "shopifySource": "metaobject"})
    watches.append({"handle": "draft", "sourceHandle": "draft", "status": "draft", "brand": "atelier-new", "shopifySource": "theme_file"})
    (extract / "watches.jsonl").write_text("".join(json.dumps(w) + "\n" for w in watches), encoding="utf-8")
    sample = tmp_path / "zx.csv"

    code, _ = run(tmp_path, good_web(), ROWS, "--extract", str(extract), "--zx-sample", "5", "--zx-out", str(sample))

    assert code == 0
    lines = sample.read_text(encoding="utf-8").splitlines()
    assert lines[0] == "old_link,should_open"
    assert len(lines) == 6
    for line in lines[1:]:
        old, new = line.split(",")
        handle = old.split("#zx=")[1]
        assert old.startswith(f"{SITE}/pages/zi-brand/atelier#zx=")
        assert new == f"{SITE}/apps/zi/brands/atelier-new/{handle}"
        assert handle not in {"own", "draft"}
