"""A Shopify shop's ``/products.json`` (PIPE-1). A shop's own prices are never imported: they are offers, not evidence."""

from __future__ import annotations

import json
from urllib.parse import urlsplit

from zi_importers.common.http import FetchError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.sources.base import Collected, Item, at_path, public_link, text_value

NEEDS = "urls"
_LINKS = {"only_path", "only_value"}


def check(links: dict, fields: dict, photos: dict) -> None:
    if set(links) - _LINKS or len(set(links)) == 1:
        raise ValueError("[links] takes only_path and only_value together")
    for name, path in fields.items():
        if name.startswith("retail_") or "price" in str(path).lower():
            raise ValueError(f"{name}: a shop's own price is never imported")
    if "title" not in fields and "reference" not in fields:
        raise ValueError("the field map needs a title or a reference")


def source_hosts(brand) -> tuple[str, ...]:
    return brand.hosts


def _products(body: bytes, url: str) -> list:
    try:
        products = json.loads(body.decode("utf-8")).get("products")
    except (ValueError, AttributeError):
        products = None
    if not isinstance(products, list):
        raise ValueError(f"{url} did not answer with a product list")
    return products


def collect(brand, fetch) -> Collected:
    result = Collected()
    only, wanted = brand.links.get("only_path"), brand.links.get("only_value")
    asked = 0
    for start in brand.start_urls:
        base = start.rstrip("/")
        origin = f"https://{urlsplit(base).netloc}"
        number = 1
        while True:
            url = f"{base}/products.json?limit=250&page={number}"
            if asked >= brand.max_pages:
                result.problems.append((url, "the page limit of this brand was reached"))
                result.complete = False
                break
            asked += 1
            try:
                page = fetch(url)
            except (FetchError, RobotsDisallowed) as error:
                if number == 1:
                    raise
                result.problems.append((url, str(error)))
                result.complete = False
                break
            products = _products(page.body, url)
            if not products:
                break
            for product in products:
                if not isinstance(product, dict) or (only and at_path(product, only) != wanted):
                    continue
                data = dict(brand.constants)
                for name, path in brand.fields.items():
                    value = text_value(name, at_path(product, path))
                    if value is not None:
                        data[name] = value
                listed = at_path(product, brand.photos["selector"]) if "selector" in brand.photos else []
                listed = listed if isinstance(listed, list) else [listed]
                photos = [link for href in listed if isinstance(href, str) and (link := public_link(origin, href))]
                page_url = f"{origin}/products/{product.get('handle')}" if product.get("handle") else url
                result.items.append(Item(data=data, url=page_url, photos=photos))
            number += 1
    return result
