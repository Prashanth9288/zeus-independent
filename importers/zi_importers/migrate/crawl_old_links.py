"""A-3.6: after go-live, follow every old address and confirm that none is gone.

    uv run --directory importers python -m zi_importers.migrate.crawl_old_links --list redirects.csv

``--list`` is the approved list of the redirect script (A-3.3). Each old address is followed with the polite fetcher of
A-1.2 and must end on the page the list names. The answers go to a report, one line each; a later run skips the ones
already ``ok``, so a crawl bigger than one day's limit simply continues the next day. Our own site is the only one asked.

With ``--extract`` (Person B's extract) and ``--zx-sample N`` it also writes N old ``#zx=`` links, each with the address it
should open, to be tried by hand in a real browser: no request can test those, because a browser never sends the part
after ``#``.

Exit: 0 every address is ok; 1 something is not; 2 the input is wrong; 3 stopped (refused by the site, or the day's limit).
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import re
import sys
from collections.abc import Callable, Sequence
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from zi_importers.common.blocks import Blocked
from zi_importers.common.http import FetchError, PoliteFetcher
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import DailyLimitReached, Throttle
from zi_importers.common.url_safety import UnsafeUrl, check_url

DEFAULT_SITE = "https://zeuskicks.com"
DEFAULT_REPORT = "data/crawl/old-links.jsonl"
DEFAULT_ZX_OUT = "data/crawl/zx-sample.csv"
_STATUS = re.compile(r"HTTP (\d{3})")


class BadInput(Exception):
    pass


def read_list(path: Path) -> list[tuple[str, str]]:
    """The (old path, new path) pairs of the redirect script's CSV. Both must be paths of our own site."""
    rows: list[tuple[str, str]] = []
    with path.open(encoding="utf-8", newline="") as file:
        for number, row in enumerate(csv.DictReader(file), start=2):
            old, new = row.get("path") or "", row.get("target") or ""
            if not old.startswith("/pages/") or not (new == "/apps/zi" or new.startswith("/apps/zi/")):
                raise BadInput(f"{path.name} line {number}: not an old page and a new page of this site")
            rows.append((old, new))
    if not rows:
        raise BadInput(f"{path.name} holds no address")
    return rows


def site_origin(site: str) -> str:
    parts = urlsplit(site)
    if parts.scheme != "https" or not parts.netloc or parts.path.strip("/") or parts.query or parts.fragment:
        raise BadInput("--site must be a plain https address, such as https://zeuskicks.com")
    return f"https://{parts.netloc}"


def follow(fetcher: PoliteFetcher, origin: str, old: str, new: str) -> dict[str, str]:
    """One old address. A block or the daily limit is not caught: the whole run stops on those."""
    try:
        page = fetcher.fetch(origin + quote(old, safe="/%"))
    except RobotsDisallowed:
        return {"path": old, "target": new, "result": "robots", "detail": "robots.txt does not allow this address"}
    except (FetchError, UnsafeUrl) as error:
        status = _STATUS.search(str(error))
        gone = status is not None and status.group(1) in {"404", "410"}
        return {"path": old, "target": new, "result": "not_found" if gone else "error", "detail": str(error)}
    landed = urlsplit(page.url)
    there = unquote(landed.path).rstrip("/") == unquote(new).rstrip("/") and f"https://{landed.netloc}" == origin
    return {"path": old, "target": new, "result": "ok" if there else "wrong_target", "detail": page.url}


def read_report(path: Path) -> dict[str, dict[str, str]]:
    if not path.exists():
        return {}
    lines = path.read_text(encoding="utf-8").splitlines()
    return {row["path"]: row for row in (json.loads(line) for line in lines if line.strip())}


def write_report(path: Path, results: dict[str, dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in results.values())
    path.write_text(text, encoding="utf-8")


def _rows(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def zx_sample(extract: Path, origin: str, count: int, seed: int) -> list[tuple[str, str]]:
    """Old #zx= links of active watches that never had a page of their own, each with the page it should open."""
    brands = {b["handle"]: b for b in _rows(extract / "brands.jsonl") if b.get("status") == "active" and b.get("sourceHandle")}
    links = [
        (
            f"{origin}/pages/zi-brand/{brands[w['brand']]['sourceHandle']}#zx={w['sourceHandle']}",
            f"{origin}/apps/zi/brands/{brands[w['brand']]['handle']}/{w['handle']}",
        )
        for w in _rows(extract / "watches.jsonl")
        if w.get("status") == "active" and w.get("shopifySource") != "metaobject" and w.get("sourceHandle") and w.get("brand") in brands
    ]
    return random.Random(seed).sample(links, min(count, len(links)))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="crawl_old_links", description="Follow every old address after go-live.")
    parser.add_argument("--list", required=True, type=Path, help="the approved redirect list (CSV)")
    parser.add_argument("--site", default=DEFAULT_SITE)
    parser.add_argument("--report", type=Path, default=Path(DEFAULT_REPORT))
    parser.add_argument("--extract", type=Path, help="Person B's extract, for the #zx= sample")
    parser.add_argument("--zx-sample", type=int, default=0, help="how many old #zx= links to write out")
    parser.add_argument("--zx-out", type=Path, default=Path(DEFAULT_ZX_OUT))
    parser.add_argument("--seed", type=int, default=1, help="the same seed picks the same sample")
    return parser


def main(argv: Sequence[str] | None = None, *, fetcher: PoliteFetcher | None = None, say: Callable[[str], None] = print) -> int:
    args = _parser().parse_args(argv)
    try:
        origin = site_origin(args.site)
        check_url(origin + "/")
        rows = read_list(args.list)
        if args.zx_sample and not args.extract:
            raise BadInput("--zx-sample needs --extract")
        sample = zx_sample(args.extract, origin, args.zx_sample, args.seed) if args.zx_sample else []
    except (BadInput, UnsafeUrl, OSError, KeyError, ValueError) as error:
        say(f"Nothing was asked: {error}")
        return 2
    if args.zx_sample:
        args.zx_out.parent.mkdir(parents=True, exist_ok=True)
        args.zx_out.write_text("old_link,should_open\n" + "".join(f"{a},{b}\n" for a, b in sample), encoding="utf-8")
        say(f"{len(sample)} old #zx= links to try in a browser: {args.zx_out}")

    if fetcher is None:
        state = args.report.with_name("throttle.json")
        fetcher = PoliteFetcher(throttle=Throttle(state_path=state), cache_dir=None)
    results = read_report(args.report)
    stopped = None
    for old, new in rows:
        before = results.get(old)
        if before and before["result"] == "ok" and before["target"] == new:
            continue
        try:
            results[old] = follow(fetcher, origin, old, new)
        except Blocked as error:
            stopped = f"Stopped: the site refused us ({error.reason}). Nothing more was asked."
        except DailyLimitReached as error:
            stopped = f"Stopped: {error}. Run the same command tomorrow to go on."
        if stopped:
            break
        write_report(args.report, results)
        if results[old]["result"] != "ok":
            say(f"{results[old]['result']}: {old} -> {results[old]['detail']}")

    wanted = [results[old] for old, _ in rows if old in results]
    ok = sum(1 for row in wanted if row["result"] == "ok")
    if stopped:
        say(stopped)
    say(f"{len(rows)} addresses: {ok} ok, {len(wanted) - ok} not ok, {len(rows) - len(wanted)} not asked yet")
    if stopped:
        return 3
    return 0 if ok == len(rows) else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
