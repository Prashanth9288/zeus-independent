"""The market listing collector (A-5.2, PIPE-2 and PIPE-4): the day's queue in, the day's delivery out.

    python -m zi_importers.market.collect (--site | --queue <saved answer of the queue route>) [--out data/market]
        [--config configs/market.toml] [--saved <folder of saved pages>] [--cap <lookups>]

With ``--site`` it asks the site for today's queue and hands the results back (Person B's two routes, B-5.2, with the
importer's key); with ``--queue`` it only writes the files. It reads only the "Direct Matches" listings, drops the
placeholder listing, takes only prices in US dollars, and stops at the first bot or human check (exit 3). Without
``--saved`` it refuses unless the settings allow live lookups (AP-37). The shapes are in team/contracts/importers.md
section 4.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tomllib
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from urllib.parse import quote_plus, urljoin

from zi_importers.common.blocks import EXIT_BLOCKED, Blocked
from zi_importers.common.http import FetchError, HttpClientTransport, PoliteFetcher
from zi_importers.common.payload_client import PayloadClient, PayloadError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import DailyLimitReached, SystemClock, Throttle
from zi_importers.common.url_safety import UnsafeUrl, check_url
from zi_importers.saved_pages import InstantClock, SavedPages
from zi_importers.sources import selectors
from zi_importers.sources.base import clean_number

__all__ = ["MarketConfig", "collect", "deliveries", "load_config", "main", "parse_listings", "read_queue"]

_POLICY = Path(__file__).resolve().parents[3] / "src" / "domain" / "rules" / "brand-policy.json"
# The listing that appears on unrelated references (PRD 8.2).
_PLACEHOLDER = ("shk watches", 344000)
_REQUIRED = ("section", "listing", "price", "link")
# The brands whose notes go by model, not by reference (MODEL_CODE_BRANDS in src/domain/market-note/rules.ts).
MODEL_BRANDS = ("f-p-journe",)
# What Person B's results route takes (src/server/market/); a test holds these to its own numbers.
MAX_LINES, MAX_LISTINGS, MAX_PRICE, MAX_BYTES, MAX_REASON = 40, 200, 100_000_000, 900_000, 500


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
    folded = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", " ", folded).strip()


def _model_name(item: dict) -> str:
    """The model's name, for a brand whose notes go by model: the key ends in it (``<collection>--<name>``)."""
    return _plain(str(item.get("modelKey") or "").rsplit("--", 1)[-1]) if item.get("brand") in MODEL_BRANDS else ""


# Any sign, code or name of money that is not the US dollar. TRY only in capitals and on its own: "try" is a word, and
# ENTRY and COUNTRY end in it.
_OTHER_MONEY = re.compile(
    "[\u20ac\u00a3\u00a5\u20a3\u20b9\u20a9\u20bd\u20ba\u0e3f\u20ab\u20aa]|(?<![a-z])(?!usd?\\$)[a-z]{1,3}\\$|(?-i:(?<![A-Za-z])TRY(?![A-Za-z]))|(?<![a-z])(?:"
    "aed|aud|bhd|brl|cad|chf|cny|czk|dkk|eur|gbp|hkd|huf|idr|ils|inr|jpy|krw|kwd|mxn|myr|nok|ntd|nzd|php|pln|qar|rmb|rub|"
    "sar|sek|sfr|sgd|thb|twd|vnd|zar|australian|canadian|hong kong|mexican|new zealand|singapore|euros?|francs?|pounds?|"
    "yen|yuan|renminbi|pesos?|rupees?|rupiah|dirhams?|riyals?|dinars?|baht|ringgit|zloty|lira"
    ")(?![a-z])", re.IGNORECASE)


def _usd(text: str) -> int | float | None:
    """The amount, only when the price says it is in US dollars and names no other money."""
    text = text.strip()
    if _OTHER_MONEY.search(text) or not (re.search(r"\bUSD\b", text) or re.match(r"(?:US)?\$\s*\d", text)):
        return None
    try:
        amount = float(clean_number(text))
    except ValueError:
        return None
    return int(amount) if amount.is_integer() else amount


def parse_listings(page: str, at: str, item: dict, config: MarketConfig, day: str) -> tuple[list, dict] | None:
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

    model = _model_name(item)
    for node in (node for section in sections for node in selectors.select(section, chosen["listing"])):
        price = _usd(first(node, "price"))
        if price is None:
            drop("not_usd")
            continue
        if (first(node, "seller").casefold(), price) == _PLACEHOLDER:
            drop("placeholder")
            continue
        if price > MAX_PRICE:
            drop("price_too_high")
            continue
        url = urljoin(at, first(node, "link"))
        try:
            check_url(url)
        except UnsafeUrl:
            drop("no_link")
            continue
        if len(listings) == MAX_LISTINGS:
            drop("too_many")
            continue
        named = model and f" {model} " in f" {_plain(node.text())} "
        listings.append({"reference": first(node, "reference") or None, "modelKey": item["modelKey"] if named else None,
                         "priceUsd": price, "shownRetailUsd": _usd(first(node, "retail")), "url": url, "seenOn": day})
    return listings, dropped


def _query_of(item: dict) -> str | None:
    """What to search for, or None when the queue item does not say enough."""
    if item.get("brand") in MODEL_BRANDS:
        return _model_name(item) or None
    return item.get("reference") or None


def read_queue(answer: object) -> tuple[str, list[dict], bool]:
    """The day, its watches and whether a human check has already ended the day, from the queue route's answer."""
    answer = answer if isinstance(answer, dict) else {}
    day, items = answer.get("date"), answer.get("items")
    try:
        whole = isinstance(day, str) and date.fromisoformat(day).isoformat() == day
    except ValueError:
        whole = False
    if not whole or not isinstance(items, list) or not all(
            isinstance(item, dict) and isinstance(item.get("watch"), str) and item["watch"] for item in items):
        raise ValueError("the answer is not the market queue (date and items)")
    return day, items, answer.get("blocked") is True


def collect(items: list[dict], config: MarketConfig, fetch: Callable, *, day: str, write: Callable[[dict], None],
            cap: int, done: set[str]) -> int:
    """Look up each queued watch and ``write`` its line as soon as it is known. Returns the exit code."""
    policy = json.loads(_POLICY.read_text(encoding="utf-8"))
    excluded = {*policy["excluded"], *policy["notZiBrand"]}
    code = lookups = 0
    for item in items:
        if item["watch"] in done:
            continue
        line = {"watch": item["watch"], "listings": [], "dropped": {}}
        query = _query_of(item)
        if item.get("brand") in excluded or query is None:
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
        found = parse_listings(page.body.decode("utf-8", "replace"), page.url, item, config, day)
        if found is None:
            write({**line, "status": "failed", "reason": "the page has no Direct Matches section"})
            code = 1
            continue
        listings, dropped = found
        write({**line, "status": "ok" if listings else "no_data", "listings": listings, "dropped": dropped})
        done.add(item["watch"])
    return code


def deliveries(day: str, lines: list[dict]) -> list[dict]:
    """The day's lines in the shape the results route takes, in as many parts as its size limits ask for.

    A failed lookup is left out: it is not "no data", and a watch with no line is taken again. The block goes last,
    because the site takes nothing more that day after it.
    """
    parts: list[dict] = []
    size = 0
    for line in lines:
        if line["status"] not in ("ok", "no_data"):
            continue
        sent = {"watch": line["watch"], "listings": line["listings"]}
        weight = len(json.dumps(sent)) + 2
        if not parts or len(parts[-1]["lines"]) == MAX_LINES or size + weight > MAX_BYTES:
            parts.append({"date": day, "lines": [], "blocked": None})
            size = 1000  # the date, the brackets and the longest reason
        parts[-1]["lines"].append(sent)
        size += weight
    stopped = next((line for line in lines if line["status"] == "blocked"), None)
    if stopped:
        if not parts:
            parts.append({"date": day, "lines": [], "blocked": None})
        parts[-1]["blocked"] = {"watch": stopped["watch"], "reason": stopped["reason"][:MAX_REASON]}
    return parts


def _lines(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _send(client: PayloadClient, parts: list[dict]) -> int:
    code = 0
    for part in parts:
        answer = client.call("market/results", part)
        print(f"{answer.get('looked')} looked up, {answer.get('notes')} notes, {len(answer.get('ignored') or [])} not used")
        if answer.get("failed"):
            print(f"not saved by the site: {', '.join(map(str, answer['failed']))}", file=sys.stderr)
            code = 1
    return code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.market.collect", description=__doc__.split("\n")[0])
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--site", action="store_true", help="ask the site for the queue and hand it the results")
    source.add_argument("--queue", help="a saved answer of the queue route; nothing is sent to the site")
    parser.add_argument("--out", default="data/market")
    parser.add_argument("--config", default="configs/market.toml")
    parser.add_argument("--saved", help="read saved pages from this folder instead of the web")
    parser.add_argument("--cap", type=int, help="fewer lookups than the settings allow")
    args = parser.parse_args(argv)
    code = 0
    try:
        config = load_config(args.config)
        if not args.saved and not config.live_allowed:
            raise ValueError("no live lookup until the owner confirms the site's terms allow it (AP-37)")
        client = PayloadClient.from_env() if args.site else None
        if client and args.saved and not client.is_local:
            raise ValueError("results from saved pages are handed only to a site on this computer")
        answer = client.call("market/queue", {}) if client else json.loads(Path(args.queue).read_text(encoding="utf-8"))
        day, items, ended = read_queue(answer)
        if ended:
            print("a human check has ended today's lookups; nothing more is asked until tomorrow")
            return 0

        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        journal = out / f"{day}-lookups.jsonl"
        known = _lines(journal)
        if any(line["status"] == "blocked" for line in known):
            code = EXIT_BLOCKED
        else:
            throttle = Throttle(clock=InstantClock() if args.saved else SystemClock(),
                                spacing_seconds=config.spacing_seconds, daily_limit=config.daily_limit,
                                state_path=None if args.saved else out / "throttle.json")
            fetcher = PoliteFetcher(throttle=throttle,
                                    transport=SavedPages(args.saved) if args.saved else HttpClientTransport())

            def write(line: dict) -> None:
                with journal.open("a", encoding="utf-8", newline="\n") as handle:
                    handle.write(json.dumps(line, ensure_ascii=False, sort_keys=True) + "\n")

            code = collect(items, config, fetcher.fetch, day=day, write=write,
                           cap=config.cap if args.cap is None else max(0, min(args.cap, config.cap)),
                           done={line["watch"] for line in known if line["status"] in ("ok", "no_data")})

        parts = deliveries(day, _lines(journal))
        for old in out.glob(f"{day}-delivery-*.json"):
            old.unlink()
        for number, part in enumerate(parts, 1):
            (out / f"{day}-delivery-{number:02}.json").write_text(json.dumps(part, ensure_ascii=False, indent=2) + "\n",
                                                                 encoding="utf-8")
        return code if client is None else max(code, _send(client, parts))
    except (OSError, ValueError, PayloadError, tomllib.TOMLDecodeError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return max(code, 1)


if __name__ == "__main__":
    sys.exit(main())
