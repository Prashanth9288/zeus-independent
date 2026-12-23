"""The market listing collector (A-5.2, PIPE-2 and PIPE-4): queue in, one result line per watch looked up.

    python -m zi_importers.market.collect --queue data/market/queue.jsonl --results data/market/results.jsonl
        [--config configs/market.toml] [--saved <folder of saved pages>] [--cap <lookups>]

It reads only the "Direct Matches" listings, drops the placeholder listing, takes only prices in US dollars, and stops at
the first bot or human check (exit 3). Without ``--saved`` it refuses unless the settings allow live lookups (AP-37).
The line shapes are in team/contracts/importers.md section 4.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tomllib
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote_plus, urljoin

from zi_importers.common.blocks import EXIT_BLOCKED, Blocked
from zi_importers.common.http import FetchError, HttpClientTransport, PoliteFetcher
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import DailyLimitReached, SystemClock, Throttle
from zi_importers.common.url_safety import UnsafeUrl, check_url
from zi_importers.saved_pages import InstantClock, SavedPages
from zi_importers.sources import selectors
from zi_importers.sources.base import clean_number

__all__ = ["MarketConfig", "collect", "load_config", "main", "parse_listings"]

_POLICY = Path(__file__).resolve().parents[3] / "src" / "domain" / "rules" / "brand-policy.json"
# The listing that appears on unrelated references (PRD 8.2).
_PLACEHOLDER = ("shk watches", 344000)
_REQUIRED = ("section", "listing", "price", "link")


@dataclass(frozen=True)
class MarketConfig:
    search_url: str
    live_allowed: bool
    cap: int
    spacing_seconds: int
    daily_limit: int
    selectors: dict


def load_config(path: str | Path) -> MarketConfig:
    data = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    search = data.get("search_url", "")
    if "{query}" not in search:
        raise ValueError("search_url must hold {query}")
    check_url(search.replace("{query}", "x"))
    chosen = data.get("selectors", {})
    for name in _REQUIRED:
        if name not in chosen:
            raise ValueError(f"[selectors] {name} is missing")
    for selector in chosen.values():
        selectors.compile_selector(selector)
    cap, spacing, daily = data.get("cap", 40), data.get("spacing_seconds", 60), data.get("daily_limit", 60)
    if not (isinstance(cap, int) and 1 <= cap <= 100 and isinstance(spacing, int) and spacing >= 5
            and isinstance(daily, int) and 1 <= daily <= 200):
        raise ValueError("cap, spacing_seconds or daily_limit is out of range")
    return MarketConfig(search, data.get("live_allowed") is True, cap, spacing, daily, chosen)


def _plain(text: object) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").casefold()).strip()


def _usd(text: str) -> int | float | None:
    """The amount, only when the price says it is in US dollars."""
    text = text.strip()
    if not (re.search(r"\bUSD\b", text) or re.match(r"(?:US)?\$\s*\d", text)):
        return None
    try:
        amount = float(clean_number(text))
    except ValueError:
        return None
    return int(amount) if amount.is_integer() else amount


def parse_listings(page: str, at: str, item: dict, config: MarketConfig, today: str) -> tuple[list, dict] | None:
    """The listings of one page and what was left out; None when the page has no Direct Matches section at all."""
    chosen = config.selectors
    sections = selectors.select(selectors.parse(page), chosen["section"])
    if not sections:
        return None

    def first(node, name: str) -> str:
        found = selectors.values(node, chosen[name]) if name in chosen else []
        return found[0] if found else ""

    listings: list[dict] = []
    dropped: dict[str, int] = {}

    def drop(reason: str) -> None:
        dropped[reason] = dropped.get(reason, 0) + 1

    model = _plain(item.get("modelName"))
    for node in (node for section in sections for node in selectors.select(section, chosen["listing"])):
        price = _usd(first(node, "price"))
        if price is None:
            drop("not_usd")
            continue
        if (first(node, "seller").casefold(), price) == _PLACEHOLDER:
            drop("placeholder")
            continue
        url = urljoin(at, first(node, "link"))
        try:
            check_url(url)
        except UnsafeUrl:
            drop("no_link")
            continue
        named = item["scope"] == "model" and model and f" {model} " in f" {_plain(node.text())} "
        listings.append({"reference": first(node, "reference") or None, "modelKey": item["modelKey"] if named else None,
                         "priceUsd": price, "shownRetailUsd": _usd(first(node, "retail")), "url": url, "seenOn": today})
    return listings, dropped


def _query_of(item: dict) -> str | None:
    """What to search for, or None when the queue item does not say enough."""
    if item.get("scope") == "reference":
        return item.get("reference") or None
    if item.get("scope") == "model" and item.get("modelKey"):
        return item.get("modelName") or None
    return None


def collect(items: list[dict], config: MarketConfig, fetch: Callable, *, today: str, write: Callable[[dict], None],
            cap: int, done: set[str]) -> int:
    """Look up each queued watch and ``write`` its line as soon as it is known. Returns the exit code."""
    policy = json.loads(_POLICY.read_text(encoding="utf-8"))
    excluded = {*policy["excluded"], *policy["notZiBrand"]}
    code = lookups = 0
    for item in items:
        line = {"handle": item.get("handle"), "brand": item.get("brand"), "reference": item.get("reference"),
                "modelKey": item.get("modelKey"), "scope": item.get("scope"), "lookedUpOn": today, "listings": [],
                "dropped": {}}
        if line["handle"] in done:
            continue
        query = _query_of(item)
        if not line["handle"] or line["brand"] in excluded or query is None:
            write({**line, "status": "failed", "reason": "the queue item cannot be looked up"})
            code = 1
            continue
        if lookups >= cap:
            break
        lookups += 1
        url = config.search_url.replace("{query}", quote_plus(str(query)))
        try:
            page = fetch(url)
        except Blocked as blocked:
            write({**line, "status": "blocked", "reason": blocked.reason})
            return EXIT_BLOCKED
        except DailyLimitReached as error:
            print(f"stopped: {error}", file=sys.stderr)
            return 1
        except (FetchError, RobotsDisallowed) as error:
            reason = "robots.txt forbids it" if isinstance(error, RobotsDisallowed) else str(error)
            write({**line, "status": "failed", "reason": reason})
            code = 1
            continue
        found = parse_listings(page.body.decode("utf-8", "replace"), page.url, item, config, today)
        if found is None:
            write({**line, "status": "failed", "reason": "the page has no Direct Matches section"})
            code = 1
            continue
        listings, dropped = found
        write({**line, "status": "ok" if listings else "no_data", "listings": listings, "dropped": dropped})
        done.add(line["handle"])
    return code


def _lines(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.market.collect", description=__doc__.split("\n")[0])
    parser.add_argument("--queue", required=True)
    parser.add_argument("--results", required=True)
    parser.add_argument("--config", default="configs/market.toml")
    parser.add_argument("--saved", help="read saved pages from this folder instead of the web")
    parser.add_argument("--cap", type=int, help="fewer lookups than the settings allow")
    args = parser.parse_args(argv)
    try:
        config = load_config(args.config)
        if not args.saved and not config.live_allowed:
            raise ValueError("no live lookup until the owner confirms the site's terms allow it (AP-37)")
        items = _lines(Path(args.queue))
        results = Path(args.results)
        today = datetime.now(UTC).date().isoformat()
        done = {line["handle"] for line in _lines(results)
                if line.get("lookedUpOn") == today and line.get("status") in ("ok", "no_data")}
        throttle = Throttle(clock=InstantClock() if args.saved else SystemClock(),
                            spacing_seconds=config.spacing_seconds, daily_limit=config.daily_limit,
                            state_path=None if args.saved else results.parent / "throttle.json")
        fetcher = PoliteFetcher(throttle=throttle,
                                transport=SavedPages(args.saved) if args.saved else HttpClientTransport())
        results.parent.mkdir(parents=True, exist_ok=True)

        def write(line: dict) -> None:
            with results.open("a", encoding="utf-8", newline="\n") as handle:
                handle.write(json.dumps(line, ensure_ascii=False, sort_keys=True) + "\n")

        cap = config.cap if args.cap is None else max(0, min(args.cap, config.cap))
        return collect(items, config, fetcher.fetch, today=today, write=write, cap=cap, done=done)
    except (OSError, ValueError, tomllib.TOMLDecodeError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
