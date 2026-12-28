"""Brand sites with a sitemap and structured data (PIPE-1).

The sitemap names the pages, and each product page's JSON-LD ``Product`` gives the watch; ``[fields]`` selectors fill what
it leaves out. Offers and descriptions are never read. Standard library only, so a page that builds itself with
JavaScript gives nothing and is listed.
"""

from __future__ import annotations

import html
import json
import re
import zlib
from urllib.parse import urlsplit

from zi_importers.common.http import FetchError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources import html_pages, selectors
from zi_importers.sources.base import Collected, Item, allowed_link, public_link, text_value

NEEDS = "urls"
_LOC = re.compile(r"<loc>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*</loc>", re.S)
_LINKS = {"match"}


def check(links: dict, fields: dict, photos: dict) -> None:
    if set(links) - _LINKS or not links.get("match"):
        raise ValueError("[links] match must say which sitemap addresses are watch pages")
    for selector in (*fields.values(), *([photos["selector"]] if "selector" in photos else [])):
        selectors.compile_selector(selector)


def source_hosts(brand) -> tuple[str, ...]:
    return brand.hosts


def _unpack(body: bytes, limit: int) -> str:
    if body[:2] == b"\x1f\x8b":
        unpacked = zlib.decompressobj(wbits=31).decompress(body, limit + 1)
        if len(unpacked) > limit:
            raise ValueError("a sitemap unpacks too large")
        body = unpacked
    return body.decode("utf-8", "replace")


def _products(node: object):
    if isinstance(node, list):
        for item in node:
            yield from _products(item)
    elif isinstance(node, dict):
        kind = node.get("@type")
        if "Product" in (kind if isinstance(kind, list) else [kind]):
            yield node
        else:
            yield from _products(node.get("@graph"))


def _structured(tree) -> dict:
    for script in selectors.select(tree, 'script[type="application/ld+json"]'):
        try:
            document = json.loads("".join(child for child in script.children if isinstance(child, str)))
        except ValueError:
            continue
        for product in _products(document):
            return product
    return {}


def _listed_images(value: object) -> list[str]:
    values = value if isinstance(value, list) else [value]
    return [link for item in values
            if isinstance(link := (item.get("url") if isinstance(item, dict) else item), str) and link]


def collect(brand, fetch) -> Collected:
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
            return fetch(url)
        except (FetchError, RobotsDisallowed) as error:
            if required:
                raise
            result.problems.append((url, str(error)))
            result.complete = False
            return None

    queue, visited, wanted = list(brand.start_urls), set(), []
    while queue:
        url = queue.pop(0)
        if url in visited:
            continue
        visited.add(url)
        page = read(url, required=url in brand.start_urls)
        if page is None:
            continue
        text = _unpack(page.body, brand.max_bytes)
        index = "<sitemapindex" in text
        for href in (html.unescape(found) for found in _LOC.findall(text)):
            link = allowed_link(page.url, href, brand.hosts)
            if not index and brand.links["match"] not in urlsplit(link or href).path:
                continue  # not a watch page
            if link is None:
                result.not_followed(page.url, href)
            elif index:
                queue.append(link)
            elif link not in wanted:
                wanted.append(link)

    for url in wanted:
        page = read(url, required=False)
        if page is None:
            continue
        tree = selectors.parse(page.body.decode("utf-8", "replace"))
        product = _structured(tree)
        data = dict(brand.constants)
        model = product.get("model")
        model = model.get("name") if isinstance(model, dict) else model
        for name, value in (("title", product.get("name")), ("case_material", product.get("material")),
                            ("reference", product.get("sku") or product.get("mpn") or model)):
            usable = text_value(name, value)
            if usable is not None:
                data[name] = usable
        mapped = html_pages.read_fields(brand, tree)
        data.update({name: value for name, value in mapped.items() if name in brand.fields})
        if "title" not in data and "reference" not in data:
            result.problems.append((url, "nothing readable on the page (it may need JavaScript)"))
            result.complete = False
            continue
        photos = [link for href in _listed_images(product.get("image")) if (link := public_link(page.url, href))]
        photos += [link for link in html_pages.read_photos(brand, tree, page.url) if link not in photos]
        result.items.append(Item(data=data, url=url, photos=photos))
    return result
