"""Brand site pages (PIPE-1): listing pages lead to product pages, and each product page gives one watch."""

from __future__ import annotations

import re
from collections.abc import Callable

from zi_importers.common.http import FetchError, Page
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources import selectors
from zi_importers.sources.base import NUMERIC, Collected, Item, allowed_link, read_number

NEEDS = "urls"
_FACT_LENGTH = 80  # characters; the longest plain material on the brand pages read so far has 72
_SENTENCE = re.compile(r"\b(?:we|our|you|your|it|its|is|are|was|were|has|have|this|that|which|who)\b", re.IGNORECASE)
_LINKS = {"product", "next"}


def check(links: dict, fields: dict, photos: dict) -> None:
    """Raises ValueError for a setting this kind of source cannot use."""
    unknown = set(links) - _LINKS
    if unknown:
        raise ValueError(f"unknown link setting: {', '.join(sorted(unknown))}")
    if "title" not in fields and "reference" not in fields:
        raise ValueError("the field map needs a title or a reference")
    for selector in links.values():
        selectors.compile_selector(selector)
    check_selectors(fields, photos)


def check_selectors(fields: dict, photos: dict) -> None:
    """Raises ValueError for a field that is neither a selector nor a label, or a photo selector that is not supported."""
    for selector in fields.values():
        if selectors.label_names(selector) is None:
            selectors.compile_selector(selector)
    if "selector" in photos:
        selectors.compile_selector(photos["selector"])


def source_hosts(brand) -> tuple[str, ...]:
    return brand.hosts


def _is_fact(name: str, text: str) -> bool:
    """False for a text of the brand's own beside a label ("Case" is often a heading): no prose is ever stored (rule 8)."""
    return len(text) <= _FACT_LENGTH and (name in NUMERIC or not _SENTENCE.search(text))


def read_fields(brand, tree) -> tuple[dict, dict[str, tuple[str, str]]]:
    """The mapped values of one product page, over the brand's constants, and what was left out: name -> (value, reason).

    A page may describe several versions of a watch. A label that then has different values is not guessed at: the field
    is left out, and what the page says is handed back to be listed. The same goes for a label with a text beside it that
    is no fact, and of such a text only the length is handed back.
    """
    data, left_out = dict(brand.constants), {}
    for name, selector in brand.fields.items():
        labels = selectors.label_names(selector)
        found = selectors.values(tree, selector) if labels is None else selectors.labelled(tree, labels)
        if not found:
            continue
        reason = None
        if labels is not None:
            facts = [_is_fact(name, text) for text in found]
            usable = [read_number(name, text) if name in NUMERIC else text for text in found]
            if not all(facts):
                reason = "a text beside this label is not a fact"
                found = [text if fact else f"{len(text)} characters" for text, fact in zip(found, facts, strict=True)]
            elif len({value.casefold() for value in usable}) > 1:
                reason = "the page gives different values for this"
        if reason:
            left_out[name] = (" / ".join(dict.fromkeys(found)), reason)
            data.pop(name, None)
        else:
            data[name] = read_number(name, found[0]) if name in NUMERIC else found[0]
    return data, left_out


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
        data, left_out = read_fields(brand, tree)
        result.items.append(Item(data=data, url=url, photos=read_photos(brand, tree, at), left_out=left_out))
    return result
