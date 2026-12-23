"""A-1.15 (plan v2 Task 14): compare 100 loaded watches, chosen with a fixed seed, with what was exported.

    python -m zi_importers.migrate.spot_check --records data/normalised/<date>/records.jsonl --extract <folder> [--live]

``--records`` is the normalised file made from the export (A-1.11). ``--extract`` is Person B's read-only copy of the
loaded rows: ``watches.jsonl``, ``brands.jsonl``, ``images.jsonl`` and ``market-notes.jsonl``, with the field names of the
data model (a watch's ``brand`` and ``watchCollection`` as handle and name, an image's and a note's ``watch`` as handle).
The real database is never contacted. With ``--live`` each watch that has a public page today is also looked up there
(read-only, what robots.txt allows) for its title and its enquiry code ``ZI-{handle}``.

Results go to ``<out>/spot-check.jsonl``, and ten of the watches to ``<out>/for-the-owner.csv`` for the owner's eyes.
Exit: 0 all match; 1 something differs; 2 the input is wrong; 3 stopped (refused by the site, or the day's limit).
"""

from __future__ import annotations

import argparse
import csv
import html
import io
import json
import random
import re
import sys
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

from zi_importers.common.blocks import Blocked
from zi_importers.common.http import FetchError, PoliteFetcher
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import DailyLimitReached, Throttle
from zi_importers.migrate.load import _CONTENT, _ONCE, _plain, build_writes

SIZE = 100
FOR_THE_OWNER = 10
DEFAULT_SITE = "https://zeuskicks.com"
_FIELDS = tuple(name for name in (*_ONCE.values(), *_CONTENT.values()))


class BadInput(Exception):
    pass


def read_rows(path: Path) -> list[dict]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
        rows = [json.loads(line) for line in lines if line.strip()]
    except OSError as error:
        raise BadInput(f"{path.name} cannot be read") from error
    except ValueError as error:
        raise BadInput(f"{path.name} holds a line that is not JSON") from error
    if not all(isinstance(row, dict) for row in rows):
        raise BadInput(f"{path.name} holds a line that is not a record")
    return rows


def _by_watch(rows: list[dict]) -> dict[str, list[dict]]:
    found: dict[str, list[dict]] = {}
    for row in rows:
        found.setdefault(str(row.get("watch")), []).append(row)
    return found


def _photos(rows: list[Mapping[str, Any]]) -> list[tuple]:
    return sorted((str(r.get("url")), str(r.get("credit") or ""), str(r.get("sourceUrl") or "")) for r in rows)


def _estimates(rows: list[Mapping[str, Any]]) -> list[tuple]:
    return sorted(
        tuple(str(_plain(name, row.get(name))) for name in ("lowUsd", "highUsd", "date", "basis")) for row in rows
    )


class Extract:
    def __init__(self, folder: Path) -> None:
        self.watches = {w.get("sourceHandle"): w for w in read_rows(folder / "watches.jsonl")}
        self.brands = {b.get("handle"): b.get("sourceHandle") or b.get("handle") for b in read_rows(folder / "brands.jsonl")}
        self.images = _by_watch(read_rows(folder / "images.jsonl"))
        self.notes = _by_watch(read_rows(folder / "market-notes.jsonl"))

    def differences(self, record: Mapping[str, Any]) -> list[str]:
        row = self.watches.get(record.get("source_handle") or record.get("handle"))
        if row is None:
            return ["not loaded"]
        data, children = build_writes(record, brand=record.get("brand"), collection=record.get("collection"))
        found = [name for name in _FIELDS if _plain(name, data.get(name)) != _plain(name, row.get(name))]
        if self.brands.get(row.get("brand")) != record.get("brand"):
            found.append("brand")
        if str(row.get("watchCollection") or "").casefold() != str(record.get("collection") or "").casefold():
            found.append("watchCollection")
        if row.get("status") != "draft":
            found.append("status")
        if _photos(children["images"]) != _photos(self.images.get(str(row.get("handle")), [])):
            found.append("photos")
        if _estimates(children["market-notes"]) != _estimates(self.notes.get(str(row.get("handle")), [])):
            found.append("estimate")
        return found


def old_page(origin: str, record: Mapping[str, Any]) -> str:
    """The public page a copied watch has today: its own, or for a theme-file watch its brand's."""
    if record.get("shopify_source") == "theme_file":
        return f"{origin}/pages/zi-brand/{quote(str(record.get('brand')))}"
    return f"{origin}/pages/zi-watch/{quote(str(record.get('source_handle') or record.get('handle')))}"


def live_differences(fetcher: PoliteFetcher, origin: str, record: Mapping[str, Any]) -> list[str]:
    if record.get("shopify_visibility") != "live":
        return []  # nothing public to compare with
    try:
        body = fetcher.fetch(old_page(origin, record)).body.decode("utf-8", "replace")
    except RobotsDisallowed:
        return ["live page not allowed by robots.txt"]
    except FetchError:
        return ["live page not found"]
    text = " ".join(html.unescape(body).split())
    found = []
    if " ".join(str(record.get("title")).split()) not in text:
        found.append("live title")
    code = re.escape(f"ZI-{record.get('source_handle') or record.get('handle')}")
    if not re.search(rf"{code}(?![\w-])", text):
        found.append("live enquiry code")
    return found


def _origin(site: str) -> str:
    parts = urlsplit(site)
    if parts.scheme != "https" or not parts.netloc or parts.path.strip("/") or parts.query or parts.fragment:
        raise BadInput("--site must be a plain https address")
    return f"https://{parts.netloc}"


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="spot_check", description="Compare 100 loaded watches with the export.")
    parser.add_argument("--records", required=True, type=Path)
    parser.add_argument("--extract", required=True, type=Path)
    parser.add_argument("--out", type=Path, default=Path("data/spot-check"))
    parser.add_argument("--size", type=int, default=SIZE)
    parser.add_argument("--seed", type=int, default=1, help="the same seed picks the same watches")
    parser.add_argument("--site", default=DEFAULT_SITE)
    parser.add_argument("--live", action="store_true", help="also read the public pages")
    return parser


def main(argv: Sequence[str] | None = None, *, fetcher: PoliteFetcher | None = None, say: Callable[[str], None] = print) -> int:
    args = _parser().parse_args(argv)
    try:
        origin = _origin(args.site)
        records = sorted(read_rows(args.records), key=lambda r: str(r.get("handle")))
        if not records:
            raise BadInput(f"{args.records.name} holds no record")
        extract = Extract(args.extract)
    except BadInput as error:
        say(f"Nothing was checked: {error}")
        return 2
    chosen = random.Random(args.seed).sample(records, min(max(args.size, 1), len(records)))
    args.out.mkdir(parents=True, exist_ok=True)
    if args.live and fetcher is None:
        fetcher = PoliteFetcher(throttle=Throttle(state_path=args.out / "throttle.json"), cache_dir=args.out / "pages")

    results, stopped = [], None
    for record in chosen:
        differences = extract.differences(record)
        if args.live:
            try:
                differences += live_differences(fetcher, origin, record)
            except (Blocked, DailyLimitReached) as error:
                stopped = f"Stopped: {error}"
                break
        results.append({"handle": record.get("handle"), "differences": differences, "old_page": old_page(origin, record)})

    (args.out / "spot-check.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in results), encoding="utf-8")
    table = io.StringIO()
    writer = csv.writer(table, lineterminator="\n")
    writer.writerow(["handle", "title", "old_page"])
    writer.writerows([r.get("handle"), r.get("title"), old_page(origin, r)] for r in chosen[:FOR_THE_OWNER])
    (args.out / "for-the-owner.csv").write_text(table.getvalue(), encoding="utf-8")

    for result in results:
        if result["differences"]:
            say(f"{result['handle']}: {', '.join(result['differences'])}")
    matching = sum(1 for r in results if not r["differences"])
    if stopped:
        say(stopped)
    note = "" if args.live else "; live pages not read (--live)"
    say(f"{matching} of {len(results)} watches match{note}")
    if stopped:
        return 3
    return 0 if matching == len(results) else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
