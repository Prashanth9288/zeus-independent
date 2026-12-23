"""What every source hands back to the runner."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import urldefrag, urljoin

from zi_importers.common.url_safety import UnsafeUrl, host_of

__all__ = ["Collected", "Item", "allowed_link", "clean_number"]

_NUMBER = re.compile("\\d{1,3}(?:[ \u00a0'\u2019]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)*")


@dataclass
class Item:
    """One watch as a source gave it: record keys (see contract shopify-copy.md section 8) and the page it came from."""

    data: dict
    url: str
    photos: list[str] = field(default_factory=list)


@dataclass
class Collected:
    items: list[Item] = field(default_factory=list)
    problems: list[tuple[str, str]] = field(default_factory=list)  # (address, what went wrong)
    complete: bool = True  # False: something was not read, so a watch that was not seen may still exist


def allowed_link(base: str, href: str, hosts: tuple[str, ...]) -> str | None:
    """The full address of a link, or None when it is not an https page on one of the brand's own hosts."""
    link = urldefrag(urljoin(base, href.strip()))[0]
    try:
        return link if host_of(link) in hosts else None
    except UnsafeUrl:
        return None


def clean_number(text: str) -> str:
    """"40,5 mm" -> "40.5", "CHF 12,500" -> "12500". Text with no digits is returned as it is, to be refused later."""
    found = _NUMBER.search(text)
    if not found:
        return text
    number = re.sub("[ \u00a0'\u2019]", "", found.group(0))
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?", number) or re.search(r",\d{1,2}$", number):
        return number.replace(".", "").replace(",", ".")
    return number.replace(",", "")
