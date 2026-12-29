"""Helpers shared by the source tests: settings from text, and a fetch that answers from a dictionary."""

from __future__ import annotations

import json

from zi_importers import config
from zi_importers.common.http import FetchError, Page

SHOP = "https://shop.sample-atelier.example.com"


def settings(tmp_path, kind: str, body: str, *, start: str | None = SHOP):
    path = tmp_path / "brand.toml"
    top = f'brand = "sample-atelier"\nsource = "Sample source"\nkind = "{kind}"\n'
    if start:
        top += f"start_urls = [{json.dumps(start)}]\n"
    path.write_text(top + body, encoding="utf-8")
    return config.load_config(path)


class Fetch:
    """``pages`` maps an address to text or bytes; anything else raises the error a 404 raises."""

    def __init__(self, pages: dict):
        self.pages, self.asked = pages, []

    def __call__(self, url: str, **_kwargs) -> Page:
        self.asked.append(url)
        if url not in self.pages:
            raise FetchError(f"HTTP 404 from {url}")
        body = self.pages[url]
        return Page(url, 200, {}, body if isinstance(body, bytes) else body.encode("utf-8"), 0.0, False)
