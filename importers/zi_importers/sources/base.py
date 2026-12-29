"""What every source hands back to the runner."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import urldefrag, urljoin

from zi_importers.common.url_safety import UnsafeUrl, host_of

__all__ = ["NUMERIC", "Collected", "Item", "allowed_link", "at_path", "clean_number", "public_link", "read_number",
           "text_value"]

# Record keys that hold a number, so "40,5 mm" is read as 40.5.
NUMERIC = {"case_diameter_mm", "thickness_mm", "power_reserve_h", "water_resistance_m", "limited_to",
           "year_introduced", "year_discontinued", "retail_price_original"}

# The units a measured key is written in, and what one of them is in the unit of the key.
_MM = dict.fromkeys(("mm", "millimetre", "millimetres", "millimeter", "millimeters"), 1)
_HOURS = dict.fromkeys(("h", "hr", "hrs", "hour", "hours", "heure", "heures", "stunde", "stunden", "ore"), 1)
_DAYS = dict.fromkeys(("day", "days", "jour", "jours", "tag", "tage", "giorni"), 24)
_METRES = dict.fromkeys(("m", "metre", "metres", "meter", "meters", "m\u00e8tre", "m\u00e8tres", "metri"), 1)
_PRESSURE = dict.fromkeys(("bar", "bars", "atm", "atms", "atmosphere", "atmospheres"), 10)
_UNITS = {"case_diameter_mm": _MM, "thickness_mm": _MM, "power_reserve_h": _HOURS | _DAYS,
          "water_resistance_m": _METRES | _PRESSURE}

_NUMBER = re.compile("\\d{1,3}(?:[ \u00a0'\u2019]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)*")
# A number with the word or inch sign after it.
_MEASURE = re.compile(f"({_NUMBER.pattern})[\\s-]*([^\\W\\d_]+|[\"'\u2032\u2033\u201d\u2019])?")
_SPAN = re.compile(r"\d\s*(?:[-\u2013\u2014x\u00d7*]|to)\s*\d", re.IGNORECASE)  # "41 x 47 mm", "48-60 hours"


@dataclass
class Item:
    """One watch as a source gave it: record keys (see contract shopify-copy.md section 8) and the page it came from."""

    data: dict
    url: str  # "" when the source has no page (a CSV row)
    photos: list[str] = field(default_factory=list)
    credit: str | None = None  # None: the credit of the settings file
    permission: str = "not_cleared"
    left_out: dict[str, tuple[str, str]] = field(default_factory=dict)  # fields the page is not clear about: (value, reason)


@dataclass
class Collected:
    items: list[Item] = field(default_factory=list)
    problems: list[tuple[str, str]] = field(default_factory=list)  # (address, what went wrong)
    complete: bool = True  # False: something was not read, so a watch that was not seen may still exist
    rows: list[dict] = field(default_factory=list)  # further rows for exceptions.csv

    def unread(self, address: str, reason: str) -> None:
        """Something was not read: list it once, and call nothing missing in this run."""
        self.complete = False
        if (address, reason) not in self.problems:
            self.problems.append((address, reason))

    def not_followed(self, base: str, href: str) -> None:
        self.unread(urljoin(base, href.strip()), "not an https page of this brand's own site, so it was not read")


def allowed_link(base: str, href: str, hosts: tuple[str, ...]) -> str | None:
    """The full address of a link, or None when it is not an https page on one of the brand's own hosts."""
    link = urldefrag(urljoin(base, href.strip()))[0]
    try:
        return link if host_of(link) in hosts else None
    except UnsafeUrl:
        return None


def public_link(base: str, href: str) -> str | None:
    """A full public https address on any host (a photo is often on an image host); it is listed, never fetched here."""
    link = urljoin(base, href.strip())
    try:
        host_of(link)
    except UnsafeUrl:
        return None
    return link


def at_path(data: object, path: str) -> object:
    """``variants.0.sku`` in JSON data. A name applied to a list is applied to each of its items."""
    for part in path.split("."):
        if isinstance(data, list):
            if part.isdigit():
                data = data[int(part)] if int(part) < len(data) else None
            else:
                data = [item.get(part) for item in data if isinstance(item, dict)]
        else:
            data = data.get(part) if isinstance(data, dict) else None
    return data


def text_value(name: str, value: object) -> object:
    """A scalar from JSON or a cell, ready for the record builder; None when there is nothing usable."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None
        return read_number(name, value) if name in NUMERIC else value
    return value


def read_number(name: str, text: str) -> str:
    """The number in the unit of its key: "10 bar" -> "100" metres, "8 days" -> "192" hours, "11.925 mm" -> "11.925".

    A text with an unknown unit, or with two different measures, is returned as it is, to be refused and listed later.
    """
    units = _UNITS.get(name)
    if units is None:
        return clean_number(text)
    found = [(number, unit.lower()) for number, unit in _MEASURE.findall(text)]
    known = [pair for pair in found if pair[1] in units]
    if not known and not any(unit for _, unit in found):
        known = found  # no unit at all: the unit of the key
    amounts = set()
    for number, unit in known:
        # Never thousands in a millimetre field: a point or a comma is the decimal mark there.
        amount = number.replace(",", ".") if units is _MM else clean_number(number)
        if _SPAN.search(text) or not re.fullmatch(r"\d+(?:\.\d+)?", amount):
            return text
        amounts.add(round(float(amount) * units.get(unit, 1), 3))
    if len(amounts) != 1:
        return text
    amount = amounts.pop()
    return str(int(amount) if amount.is_integer() else amount)


def clean_number(text: str) -> str:
    """"40,5 mm" -> "40.5", "CHF 12,500" -> "12500". Text with no digits is returned as it is, to be refused later."""
    found = _NUMBER.search(text)
    if not found:
        return text
    number = re.sub("[ \u00a0'\u2019]", "", found.group(0))
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?", number) or re.search(r",\d{1,2}$", number):
        return number.replace(".", "").replace(",", ".")
    return number.replace(",", "")
