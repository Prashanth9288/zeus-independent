"""The list of photos to copy into Shopify Files (A-5.4, PIPE-3), made from one import run's files.

    python -m zi_importers.sources.photo_copy --run data/runs/<run id> [--out data/photos]
    python -m zi_importers.sources.photo_copy --record data/photos/<brand>.copied.jsonl --shop <name>.myshopify.com [--apply]

The first form writes ``data/photos/<brand>.jsonl`` (git-ignored), which ``src/server/photos/copy-photos.ts`` reads. A photo needs an
https address, a credit and a source link. Lines already there are kept as they are, so a permission a person has changed
in the file stays changed. The second form adds one photo row to the catalogue for each copy the TypeScript command made in
the store that ``--shop`` names (a dry run unless ``--apply``); copies in the dev store and in the live store are written to
the same file, and a test-store address must never reach a real watch. So the database must already hold a photo of that
store; for the very first ones the person says so with ``--first-from-this-store``. Nothing is uploaded here.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from zi_importers.common.links import is_web_link
from zi_importers.common.payload_client import PayloadClient, PayloadError
from zi_importers.common.shopify_reader import BadShopDomain, shop_domain
from zi_importers.common.url_safety import UnsafeUrl, check_url
from zi_importers.migrate.normalize import write_jsonl

__all__ = ["main", "photo_lines"]

# One shop's own folder, as in src/domain/rules/image-link.ts.
_STORE_FOLDER = re.compile(r"https://cdn\.shopify\.com(/s/files/[0-9]+(?:/[0-9]+){2,4}/)")


def _read(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def photo_lines(folder: Path) -> tuple[str, list[dict], int]:
    """The run's brand, the photos that can be copied and how many were left out."""
    brand = str(json.loads((folder / "result.json").read_text(encoding="utf-8")).get("brand"))
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", brand):
        raise ValueError("the run names no usable brand")
    watches = {record["handle"]: record for record in _read(folder / "records.jsonl")}
    lines, left = [], 0
    for photo in _read(folder / "photos.jsonl"):
        # A watch that was already here keeps its own handle; "record" is then its handle in records.jsonl.
        watch = watches.get(photo.get("record") or photo.get("handle"), {})
        title, reference = str(watch.get("title") or ""), str(watch.get("reference") or "")
        try:
            check_url(photo.get("url"))
        except UnsafeUrl:
            left += 1
            continue
        if not title or not photo.get("credit") or not is_web_link(photo.get("source_url")):
            left += 1
            continue
        alt = title if not reference or reference in title else f"{title}, reference {reference}"
        position = int(photo.get("position") or 0)
        lines.append({"handle": photo["handle"], "url": photo["url"],
                      "alt": alt + (f" (view {position + 1})" if position else ""),
                      "credit": photo["credit"], "pageUrl": photo["source_url"],
                      "permission": photo.get("permission") or "not_cleared", "position": position})
    return brand, lines, left


def store_folder(lines: list[dict]) -> str:
    """The one shop's folder on cdn.shopify.com that all these copies lie in."""
    found = {match.group(1) if (match := _STORE_FOLDER.match(str(line.get("url")))) else None for line in lines}
    if len(found) != 1 or None in found:
        raise ValueError("the copies do not all lie in the files of one store on cdn.shopify.com")
    return found.pop()


def record(lines: list[dict], client: PayloadClient, *, apply: bool) -> tuple[int, int, list[str]]:
    """Add the copies that have no row yet: (added, already there, watches that are not in the catalogue)."""
    added, there, unknown = 0, 0, []
    for line in lines:
        watches = client.find("watches", {"handle": {"equals": line["handle"]}})
        if not watches:
            unknown.append(line["handle"])
            continue
        watch = watches[0]
        rows = client.find("images", {"watch": {"equals": watch["id"]}})
        if any(row.get("url") == line["url"] or row.get("sourceUrl") == line["sourceUrl"] for row in rows):
            there += 1
            continue
        added += 1
        if apply:
            client.create("images", {"watch": watch["id"], "brand": watch["brand"], **{
                name: line[name] for name in ("url", "alt", "credit", "sourceUrl", "permission", "position")}})
    return added, there, unknown


def main(argv: list[str] | None = None, *, client: PayloadClient | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.sources.photo_copy", description=__doc__.split("\n")[0])
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--run", help="the folder of an import run")
    what.add_argument("--record", help="a <brand>.copied.jsonl written by the copy command")
    parser.add_argument("--shop", help="with --record: the store whose copies are recorded, as <name>.myshopify.com")
    parser.add_argument("--first-from-this-store", action="store_true",
                        help="with --record: the database holds no photo of this store yet, and it is the right database")
    parser.add_argument("--out", default="data/photos")
    parser.add_argument("--apply", action="store_true", help="with --record: really add the rows")
    args = parser.parse_args(argv)
    if args.record:
        try:
            shop = shop_domain(args.shop)
        except BadShopDomain:
            print("stopped: --record needs --shop <name>.myshopify.com, in lower case", file=sys.stderr)
            return 1
        try:
            copies = _read(Path(args.record))
            mine = [line for line in copies if line.get("shop") == shop]
            if copies and not mine:
                shops = ", ".join(sorted({str(line.get("shop")) for line in copies}))
                print(f"stopped: nothing in {args.record} was copied to {shop}; it holds copies in {shops}", file=sys.stderr)
                return 1
            client = client or PayloadClient.from_env()
            # --shop says whose copies these are; which database is written is a setting on this computer. Photos that are
            # already there show whether the two belong together: dev copies must not end up on the real site.
            folder = store_folder(mine) if mine else ""
            if mine and not args.first_from_this_store and not client.find("images", {"url": {"contains": folder}}):
                print(f"stopped: the database behind {client.base_url} holds no photo of {shop} ({folder}) yet. "
                      "If it is the right one, add --first-from-this-store", file=sys.stderr)
                return 1
            added, there, unknown = record(mine, client, apply=args.apply)
        except (OSError, ValueError, KeyError, PayloadError) as error:
            print(f"stopped: {error}", file=sys.stderr)
            return 1
        print(f"{'added' if args.apply else 'would add'} {added}, already there {there}, "
              f"left out {len(copies) - len(mine)} (copied to another store)")
        if added:
            print("each new photo is not_cleared until the owner clears it in the admin")
        for handle in unknown:
            print(f"no such watch: {handle}", file=sys.stderr)
        return 1 if unknown else 0
    try:
        brand, lines, left = photo_lines(Path(args.run))
        target = Path(args.out) / f"{brand}.jsonl"
        there = _read(target) if target.is_file() else []
    except (OSError, ValueError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1
    known = {(line["handle"], line["url"]) for line in there}  # two watches may share one picture
    added = [line for line in lines if (line["handle"], line["url"]) not in known]
    target.parent.mkdir(parents=True, exist_ok=True)
    write_jsonl(target, sorted([*there, *added], key=lambda line: (line["handle"], line["position"], line["url"])))
    print(f"{target}: added {len(added)}, kept {len(there)}, left out {left} (no credit, source or https address)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
