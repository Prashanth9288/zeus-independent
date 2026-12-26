"""Each brand's link bases and photo credit (A-1.11, plan v2 Task 12): what turns a theme file's short links into whole ones.

    python -m zi_importers.migrate.brand_bases --export data/export/<date> [--pages <folder of saved brand pages>]

prints what the normaliser will use. The normaliser calls ``for_export`` itself.

The live file has not been seen, so no single layout is assumed: a brand's part of the file runs from its handle to the next
handle, and the web address in it is its base. An address whose name says image, photo or file is for photos only. Two
addresses for one thing are not guessed between. With saved pages, an address is used only when at least one link it makes
is on that brand's page; photo links and page links are checked separately.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from pathlib import Path

__all__ = ["Base", "for_export", "join", "main", "read_bases", "read_pages"]

_COMMENT = re.compile(r"\{%-?\s*comment\s*-?%\}.*?\{%-?\s*endcomment\s*-?%\}|<!--.*?-->", re.DOTALL)
_ADDRESS = r"https?://[^\s'\"|<>,;]+"
_NAME = re.compile(r"([\w-]+)['\"]?\s*[:=]\s*['\"]?$")
_PHOTOS = re.compile(r"im(?:g|age)|photo|picture|file|cdn", re.IGNORECASE)
_CREDIT = re.compile(r"credit\w*['\"]?\s*[:=]\s*(['\"])(.+?)\1", re.IGNORECASE)
_PIPED_CREDIT = re.compile(_ADDRESS + r"\|([^|,;'\"]+)")
_ONLY_BETWEEN = re.compile(r"(?:[\s'\",]|\bor\b)*")
_NOT_SHORT = re.compile(r"[a-z][a-z0-9+.-]*:|//|\.\.|[^/]*/\.\.(?:/|$)", re.IGNORECASE)


@dataclass(frozen=True)
class Base:
    photos: str = ""
    links: str = ""
    credit: str = ""


def join(base: str, link: str) -> str:
    """The whole address of a short link, put together as a theme does it; anything else comes back as it is."""
    if not base or not link or _NOT_SHORT.match(link) or "/../" in link:
        return link
    if base.count("/") == 2:
        base += "/"
    return base + (link.lstrip("/") if base.endswith("/") else link)


def read_bases(text: str, handles: Iterable[str]) -> tuple[dict[str, Base], dict[str, list[str]]]:
    """The base of each brand named in the file, and the brands with more than one address for the same thing."""
    names = sorted(set(handles), key=len, reverse=True)
    if not names:
        return {}, {}
    text = _COMMENT.sub(" ", text).replace("\\/", "/")
    token = re.compile(rf"(?P<address>{_ADDRESS})|(?<![\w-])(?P<handle>{'|'.join(map(re.escape, names))})(?![\w-])")
    parts: list[tuple[list[str], int, int]] = []  # the handles of one part, and where its text starts and ends
    for match in token.finditer(text):
        if match["address"]:
            continue
        if parts and _ONLY_BETWEEN.fullmatch(text, parts[-1][1], match.start()):
            parts[-1] = ([*parts[-1][0], match["handle"]], match.end(), len(text))
            continue
        if parts:
            parts[-1] = (parts[-1][0], parts[-1][1], match.start())
        parts.append(([match["handle"]], match.end(), len(text)))

    photos: dict[str, list[str]] = {}
    links: dict[str, list[str]] = {}
    credits: dict[str, str] = {}
    for owners, start, end in parts:
        part = text[start:end]
        credit = _CREDIT.search(part)
        piped = _PIPED_CREDIT.search(part)
        words = credit[2].strip() if credit else piped[1].strip() if piped else ""
        for found in re.finditer(_ADDRESS, part):
            name = _NAME.search(part, 0, found.start())
            kind = photos if name and _PHOTOS.search(name[1]) else links
            for owner in owners:
                if found[0] not in kind.setdefault(owner, []):
                    kind[owner].append(found[0])
        for owner in owners:
            if words:
                credits.setdefault(owner, words)

    bases, unclear = {}, {}
    for handle in sorted({*photos, *links}):
        own, other = photos.get(handle, []), links.get(handle, [])
        if len(own) > 1 or len(other) > 1:
            unclear[handle] = [*own, *other]
            continue
        # One address with no name of its own serves for both; a photo address never makes a source link.
        bases[handle] = Base(photos=(own or other)[0], links=other[0] if other else "", credit=credits.get(handle, ""))
    return bases, unclear


def read_pages(folder: str | Path, handles: Iterable[str]) -> dict[str, str]:
    """The saved page of each brand: an .html file belongs to the longest handle in its name."""
    folder = Path(folder)
    if not folder.is_dir():
        raise ValueError(f"{folder} is not a folder of saved pages")
    names = sorted(set(handles), key=len, reverse=True)
    pages: dict[str, str] = {}
    for path in sorted([*folder.rglob("*.html"), *folder.rglob("*.htm")]):
        stem = path.stem.lower()
        owner = next((name for name in names if re.search(rf"(?<![a-z0-9]){re.escape(name)}(?![a-z0-9])", stem)), None)
        if owner:
            pages[owner] = pages.get(owner, "") + path.read_text(encoding="utf-8", errors="replace")
    return pages


def _on_page(page: str, links: Iterable[str]) -> bool:
    page = html.unescape(page).replace("\\/", "/")
    return any(link.split("://", 1)[-1].split("?", 1)[0] in page for link in links)


def for_export(root: str | Path, short: Mapping[str, tuple[list[str], list[str]]],
               pages: str | Path | None = None) -> tuple[dict[str, Base], list[tuple[str, str, str | None]]]:
    """The bases to use, and ``(brand, reason, address)`` for whatever a person must look at.

    ``short`` holds, for each brand with a theme file, the short photo links and the short page links of its watches.
    """
    root = Path(root)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    path = root / "theme" / str(manifest.get("brand_bases_file") or "sections/zi-brand.liquid")
    bases, unclear = read_bases(path.read_text(encoding="utf-8") if path.is_file() else "", short)
    saved = read_pages(pages, short) if pages is not None else {}
    rows: list[tuple[str, str, str | None]] = []
    for handle, (photos, links) in sorted(short.items()):
        base = bases.get(handle)
        if not photos and not links:
            continue
        if handle in unclear:
            rows.append((handle, "the theme names more than one address for this brand; none is used", ", ".join(unclear[handle])))
        elif base is None:
            rows.append((handle, "its links are short and the theme names no address to complete them", None))
        elif pages is not None and handle not in saved:
            rows.append((handle, "no saved page to check it against; used unchecked", base.photos))
        elif pages is not None:
            for kind, words, given in (("photos", "photo", photos), ("links", "page", links)):
                start = getattr(base, kind)
                if start and given and not _on_page(saved[handle], [join(start, link) for link in given]):
                    reason = f"none of the {words} links it makes is on the brand's saved page, so it is not used"
                    rows.append((handle, reason, start))
                    bases[handle] = replace(bases[handle], **{kind: ""})
    return bases, rows


def main(argv: list[str] | None = None) -> int:
    from zi_importers.migrate.normalize import short_links

    parser = argparse.ArgumentParser(prog="python -m zi_importers.migrate.brand_bases", description=__doc__.split("\n")[0])
    parser.add_argument("--export", required=True, help="the export folder (data/export/<date>)")
    parser.add_argument("--pages", help="a folder of saved brand pages to check the bases against")
    args = parser.parse_args(argv)
    try:
        short = short_links(Path(args.export))
        bases, rows = for_export(args.export, short, args.pages)
    except (OSError, ValueError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1
    for handle, base in sorted(bases.items()):
        print(f"{handle}: photos {base.photos or '-'}, links {base.links or '-'}, credit {base.credit or '-'}")
    for handle, reason, address in rows:
        print(f"LOOK AT {handle}: {reason}{f' ({address})' if address else ''}")
    print(f"{sum(1 for base in bases.values() if base.photos)} of {len(short)} brands have an address")
    return 0


if __name__ == "__main__":
    sys.exit(main())
