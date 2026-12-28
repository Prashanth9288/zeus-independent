"""A brand's own JSON catalogue (PIPE-1, the Audemars Piguet style): a list of watches somewhere in a JSON document."""

from __future__ import annotations

import json

from zi_importers.common.http import FetchError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources.base import Collected, Item, allowed_link, at_path, public_link, text_value

NEEDS = "urls"
_LINKS = {"items", "url", "next"}


def check(links: dict, fields: dict, photos: dict) -> None:
    if set(links) - _LINKS:
        raise ValueError(f"unknown link setting: {', '.join(sorted(set(links) - _LINKS))}")
    if not links.get("items"):
        raise ValueError("[links] items must say where the list of watches is")
    if "title" not in fields and "reference" not in fields:
        raise ValueError("the field map needs a title or a reference")


def source_hosts(brand) -> tuple[str, ...]:
    return brand.hosts


def collect(brand, fetch) -> Collected:
    result = Collected()
    queue, visited = list(brand.start_urls), set()
    while queue:
        url = queue.pop(0)
        if url in visited:
            continue
        if len(visited) >= brand.max_pages:
            result.problems.append((url, "the page limit of this brand was reached"))
            result.complete = False
            break
        visited.add(url)
        try:
            page = fetch(url, accept="application/json")
        except (FetchError, RobotsDisallowed) as error:
            if url in brand.start_urls:
                raise
            result.problems.append((url, str(error)))
            result.complete = False
            continue
        document = json.loads(page.body.decode("utf-8"))
        listed = at_path(document, brand.links["items"])
        if not isinstance(listed, list):
            raise ValueError(f"{url} has no list at {brand.links['items']}")
        for entry in listed:
            data = dict(brand.constants)
            for name, path in brand.fields.items():
                value = text_value(name, at_path(entry, path))
                if value is not None:
                    data[name] = value
            href = at_path(entry, brand.links["url"]) if "url" in brand.links else None
            link = allowed_link(page.url, href, brand.hosts) if isinstance(href, str) else None
            shown = at_path(entry, brand.photos["selector"]) if "selector" in brand.photos else []
            shown = shown if isinstance(shown, list) else [shown]
            photos = [found for one in shown if isinstance(one, str) and (found := public_link(page.url, one))]
            result.items.append(Item(data=data, url=link or page.url, photos=photos))
        following = at_path(document, brand.links["next"]) if "next" in brand.links else None
        if isinstance(following, str) and following:
            link = allowed_link(page.url, following, brand.hosts)
            if link:
                queue.append(link)
            else:
                result.not_followed(page.url, following)
        elif following:
            result.unread(page.url, f"the next page is given as {following!r}, which is not an address")
    return result
