"""Archived copies of pages a brand has taken down (PIPE-1, discontinued models), from the Internet Archive.

``start_urls`` are the old pages' own addresses. For each, the archive's index gives the latest copy it has, and that copy
is read with the same selectors as a live page. A page that the brand's own robots.txt closes is not asked for. Every
value's source is the archive copy, and a photo carries the brand's credit and the date of the copy.
"""

from __future__ import annotations

import json
from datetime import datetime
from urllib.parse import urlencode, urljoin, urlsplit

from zi_importers.common.http import FetchError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources import html_pages, selectors
from zi_importers.sources.base import Collected, Item

NEEDS = "urls"
_ARCHIVE = "web.archive.org"


def check(links: dict, fields: dict, photos: dict) -> None:
    if links:
        raise ValueError("a wayback source takes no [links]: start_urls are the old pages themselves")
    html_pages.check(links, fields, photos)


def source_hosts(brand) -> tuple[str, ...]:
    return (_ARCHIVE,)


def _latest(body: bytes) -> str | None:
    """The timestamp of the last copy in the archive index's answer (a header row, then one row per copy)."""
    rows = json.loads(body.decode("utf-8") or "[]")
    if not isinstance(rows, list) or len(rows) < 2:
        return None
    stamp = dict(zip(rows[0], rows[-1], strict=False)).get("timestamp", "")
    return stamp if len(stamp) == 14 and stamp.isdigit() else None


def collect(brand, fetch) -> Collected:
    result = Collected()
    result.complete = False  # an archive is never the whole catalogue: nothing is called missing
    for number, original in enumerate(brand.start_urls):
        if number >= brand.max_pages:
            result.problems.append((original, "the page limit of this brand was reached"))
            break
        query = urlencode({"url": original, "output": "json", "filter": "statuscode:200", "limit": "-1"})
        try:
            stamp = _latest(fetch(f"https://{_ARCHIVE}/cdx/search/cdx?{query}", copy_of=original).body)
            if stamp is None:
                result.problems.append((original, "the archive has no copy of this page"))
                continue
            copy = f"https://{_ARCHIVE}/web/{stamp}id_/{original}"
            tree = selectors.parse(fetch(copy, copy_of=original).body.decode("utf-8", "replace"))
        except (FetchError, RobotsDisallowed, ValueError) as error:
            result.problems.append((original, str(error)))
            continue
        data, left_out = html_pages.read_fields(brand, tree)
        photos = []
        for href in selectors.values(tree, brand.photos["selector"]) if "selector" in brand.photos else []:
            link = urljoin(original, href)
            if urlsplit(link).hostname in (*brand.hosts, *brand.photos.get("hosts", ())):
                photos.append(f"https://{_ARCHIVE}/web/{stamp}im_/{link}")
        seen = datetime.strptime(stamp, "%Y%m%d%H%M%S")
        credit = f"{brand.photos.get('credit') or brand.brand} (Internet Archive copy, {seen.day} {seen:%B %Y})"
        # Credited archive photos are approved for old models only (guide A-5.3); anything else waits for the owner.
        old = str(data.get("production_status", "")).lower() == "discontinued"
        result.items.append(Item(data=data, url=copy, photos=photos, credit=credit,
                                 permission="public_credited" if old else "not_cleared", left_out=left_out))
    return result
