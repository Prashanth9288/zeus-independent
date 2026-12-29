"""One brand's importer settings (``importers/configs/<brand>.toml``). See configs/sample-atelier.toml.

A setting can only make an importer more careful: nothing here switches off robots.txt, the block check or the address
check, and a brand's own prose, claims and selling prices cannot be mapped at all.
"""

from __future__ import annotations

import json
import re
import tomllib
from dataclasses import dataclass
from pathlib import Path

from zi_importers import sources
from zi_importers.common.url_safety import UnsafeUrl, host_of

__all__ = ["BrandConfig", "ConfigError", "load_config"]

_POLICY = Path(__file__).resolve().parents[2] / "src" / "domain" / "rules" / "brand-policy.json"
_HANDLE = re.compile(r"[a-z0-9][a-z0-9-]*")
# Brands whose own site may not be read by a program: only a file they or the owner send is loaded (A-6.3, A-6.9). A line
# goes only when the brand allows it in writing (docs/when-a-site-blocks.md). A handle is compared by its start and
# without hyphens, so "j-n-shapiro" and "jn-shapiro" are both caught.
_FILE_ONLY = {
    "girardperregaux": "its site blocks automatic reading",
    "ulyssenardin": "its site blocks automatic reading",
    "habring": "its site blocks automatic reading",
    "vianneyhalter": "its site blocks automatic reading",
    "jnshapiro": "its site blocks automatic reading",
    # Terms read on 30 Dec 2026: team/evidence/A/2026-12-30_phase-6_A-6.3_wave-2-terms.md
    "chopard": "its terms forbid automatic reading",
    "franckmuller": "its terms allow private use only",
    "antonsuhanov": "its terms allow no commercial use without written permission",
}
# The same by address, for a handle that is spelled in another way: the site (also its subdomains) and its line above.
_FILE_ONLY_SITES = {"chopard.com": "chopard", "franckmuller.com": "franckmuller", "anton-suhanov.com": "antonsuhanov"}
_TOP = {"brand", "source", "kind", "start_urls", "file", "spacing_seconds", "daily_limit", "max_pages", "max_bytes",
        "links", "fields", "constants", "photos"}
_FIELDS = {"title", "reference", "collection", "case_material", "case_diameter_mm", "case_diameter_text", "case_text",
           "thickness_mm", "dial_colour", "strap", "movement", "calibre", "power_reserve_h", "water_resistance_m",
           "complications", "limited_to", "year_introduced", "year_discontinued", "year_text", "edition_type",
           "production_status", "audience", "retail_price_original", "retail_price_as_of_text"}
_CONSTANTS = {"retail_currency", "collection", "case_material", "strap", "movement", "audience", "production_status",
              "edition_type"}
_PROSE = {"description", "subtitle", "story", "why_collectible", "production_note"}
_PHOTOS = {"selector", "credit", "permission", "hosts"}


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class BrandConfig:
    brand: str
    source: str
    kind: str
    start_urls: tuple[str, ...]
    hosts: tuple[str, ...]
    spacing_seconds: int
    daily_limit: int
    max_pages: int
    max_bytes: int
    links: dict
    fields: dict
    constants: dict
    photos: dict
    file: Path | None = None


def _number(data: dict, key: str, default: int, low: int, high: int) -> int:
    value = data.get(key, default)
    if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
        raise ConfigError(f"{key} must be a whole number from {low} to {high}; spacing and limits protect the site")
    return value


def _table(data: dict, key: str) -> dict:
    value = data.get(key, {})
    if not isinstance(value, dict):
        raise ConfigError(f"{key} must be a table")
    return value


def load_config(path: str | Path) -> BrandConfig:
    try:
        data = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as error:
        raise ConfigError(f"{path}: {error}") from error
    unknown = set(data) - _TOP
    if unknown:
        raise ConfigError(f"unknown setting: {', '.join(sorted(unknown))}")

    brand = data.get("brand")
    if not isinstance(brand, str) or not _HANDLE.fullmatch(brand):
        raise ConfigError("brand must be the brand's handle (lower-case letters, digits and hyphens)")
    policy = json.loads(_POLICY.read_text(encoding="utf-8"))
    if brand in {*policy["excluded"], *policy["notZiBrand"]}:
        raise ConfigError(f"{brand} is excluded: it is never imported")
    source = data.get("source")
    if not isinstance(source, str) or not source.strip():
        raise ConfigError("source must name a row of the Sources table")
    kind = data.get("kind")
    if kind not in sources.KINDS:
        raise ConfigError(f"unknown kind {kind!r}; one of: {', '.join(sorted(sources.KINDS))}")

    module = sources.KINDS[kind]
    if module.NEEDS != "file":
        for start_of_handle, why in _FILE_ONLY.items():
            if brand.replace("-", "").startswith(start_of_handle):
                raise ConfigError(f'{brand}: {why}; load a file it sends (kind = "csv")')
    start, named = data.get("start_urls"), data.get("file")
    if module.NEEDS == "file":
        if start is not None:
            raise ConfigError(f"a {kind} source reads a file, so it takes no start_urls")
        if not isinstance(named, str) or not named:
            raise ConfigError("file must name the file to read")
        start, named = [], Path(path).parent / named
    else:
        if named is not None:
            raise ConfigError(f"a {kind} source takes start_urls, not a file")
        if not isinstance(start, list) or not start:
            raise ConfigError("start_urls must be a list of addresses")
    hosts = []
    for url in start:
        try:
            host = host_of(url)
        except UnsafeUrl as error:
            raise ConfigError(f"start address {url}: {error}") from error
        for site, line in _FILE_ONLY_SITES.items():
            if host == site or host.endswith(f".{site}"):
                raise ConfigError(f'{host}: {_FILE_ONLY[line]}; load a file the brand sends (kind = "csv")')
        if host not in hosts:
            hosts.append(host)

    fields, constants, photos = _table(data, "fields"), _table(data, "constants"), _table(data, "photos")
    for name in (*fields, *constants):
        if name in _PROSE:
            raise ConfigError(f"{name}: a brand's own words are never copied")
    for name in fields:
        if name not in _FIELDS:
            raise ConfigError(f"{name} is not a field an importer may fill")
    for name, value in constants.items():
        if name not in _CONSTANTS or not isinstance(value, str):
            raise ConfigError(f"{name} is not a constant an importer may set")
    if "retail_price_original" in fields and not re.fullmatch(r"[A-Z]{3}", constants.get("retail_currency", "")):
        raise ConfigError("a retail price needs a three-letter retail_currency under [constants]")
    if set(photos) - _PHOTOS:
        raise ConfigError(f"unknown photo setting: {', '.join(sorted(set(photos) - _PHOTOS))}")
    if photos.get("permission", "not_cleared") != "not_cleared":
        raise ConfigError("photo permission is always not_cleared; only the owner clears a photo")
    links = _table(data, "links")
    try:
        module.check(links, fields, photos)
    except ValueError as error:
        raise ConfigError(str(error)) from error

    return BrandConfig(
        brand=brand, source=source, kind=kind, start_urls=tuple(start), hosts=tuple(hosts),
        spacing_seconds=_number(data, "spacing_seconds", 10, 5, 3600),
        daily_limit=_number(data, "daily_limit", 200, 1, 2000),
        max_pages=_number(data, "max_pages", 100, 1, 5000),
        max_bytes=_number(data, "max_bytes", 5 * 1024 * 1024, 1024, 20 * 1024 * 1024),
        links=links, fields=fields, constants=constants, file=named,
        photos={**photos, "hosts": tuple(photos.get("hosts", ()))},
    )
