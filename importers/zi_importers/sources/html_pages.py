"""Brand site pages (PIPE-1): listing pages lead to product pages, and each product page gives one watch."""

from __future__ import annotations

from collections.abc import Callable

from zi_importers.common.http import FetchError, Page
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources import selectors
from zi_importers.sources.base import NUMERIC, Collected, Item, allowed_link, read_number

NEEDS = "urls"
_LINKS = {"product", "next"}


def check(links: dict, fields: dict, photos: dict) -> None:
    """Raises ValueError for a setting this kind of source cannot use."""
    unknown = set(links) - _LINKS
    if unknown:
        raise ValueError(f"unknown link setting: {', '.join(sorted(unknown))}")
    if "title" not in fields and "reference" not in fields:
        raise ValueError("the field map needs a title or a reference")
    for selector in (*links.values(), *fields.values(), *([photos["selector"]] if "selector" in photos else [])):
        selectors.compile_selector(selector)


def source_hosts(brand) -> tuple[str, ...]:
    return brand.hosts


def read_fields(brand, tree) -> dict:
    """The mapped values of one product page, over the brand's constants."""
    data = dict(brand.constants)
    for name, selector in brand.fields.items():
        found = selectors.values(tree, selector)
        if found:
            data[name] = read_number(name, found[0]) if name in NUMERIC else found[0]
    return data


def read_photos(brand, tree, at: str) -> list[str]:
    photos: list[str] = []
    if "selector" in brand.photos:
        for href in selectors.values(tree, brand.photos["selector"]):
            # Only listed, never fetched here, so a photo may sit on the brand's image host.
            link = allowed_link(at, href, (*brand.hosts, *brand.photos.get("hosts", ())))
            if link and link not in photos:
                photos.append(link)
    return photos


def collect(brand, fetch: Callable[[str], Page]) -> Collected:
    """Read the brand's pages. A bot check or the daily limit is raised to the caller; nothing is retried around it."""
    result = Collected()
    pages = 0

    def read(url: str, *, required: bool):
        nonlocal pages
        if pages >= brand.max_pages:
            result.problems.append((url, "the page limit of this brand was reached"))
            result.complete = False
            return None
        pages += 1
        try:
            page = fetch(url)
        except (FetchError, RobotsDisallowed) as error:
            if required:
                raise
            reason = "robots.txt forbids it" if isinstance(error, RobotsDisallowed) else str(error)
            result.problems.append((url, reason))
            result.complete = False
            return None
        return selectors.parse(page.body.decode("utf-8", "replace")), page.url

    start = list(brand.start_urls)
    product, following = brand.links.get("product"), brand.links.get("next")
    products = [] if product else start
    queue, visited = list(start) if product else [], set()
    while queue:
        url = queue.pop(0)
        if url in visited:
            continue
        visited.add(url)
        got = read(url, required=url in start)
        if got is None:
            continue
        tree, at = got
        for href in selectors.values(tree, product):
            link = allowed_link(at, href, brand.hosts)
            if link is None:
                result.not_followed(at, href)
            elif link not in products:
                products.append(link)
        for href in selectors.values(tree, following) if following else []:
            link = allowed_link(at, href, brand.hosts)
            if link is None:
                result.not_followed(at, href)
            elif link not in visited:
                queue.append(link)

    for url in products:
        got = read(url, required=not product)
        if got is None:
            continue
        tree, at = got
        result.items.append(Item(data=read_fields(brand, tree), url=url, photos=read_photos(brand, tree, at)))
    return result
