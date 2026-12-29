"""Normalise the Shopify export (A-1.6) into ``brands.jsonl``, ``records.jsonl`` and ``exceptions.csv``.

    python -m zi_importers.migrate.normalize --export data/export/<date> --out data/normalised/<date>

Offline: it reads the export folder of A-1.4 and nothing else, and writes three files. The rule is fail closed. A claim,
a value without its source link, a field nobody has named and a watch that cannot be placed are all left out of the
output and listed in exceptions.csv for the owner; nothing is guessed. The keys of both files are listed in
team/contracts/shopify-copy.md section 8.

The store's own names for its fields and choices (agreed on 26 December 2026, issue 96) are turned into the record's names
before anything else looks at them. A name nobody has listed shows up as an ``unknown_field`` row.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from zi_importers.common.links import image_link_problem, is_web_link
from zi_importers.migrate import brand_bases, claims
from zi_importers.migrate.claims import claim_rows, exception_row

_POLICY = Path(__file__).resolve().parents[3] / "src" / "domain" / "rules" / "brand-policy.json"
_HANDLE = re.compile(r"[a-z0-9][a-z0-9_-]*")
_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
# The start of a list of objects, with any comment or Liquid tag between the bracket and the first object.
_OBJECT_LIST = re.compile(r"\[(?:\s|/\*.*?\*/|//[^\n]*|\{%.*?%\})*\{", re.DOTALL)
_SCRIPT_END = re.compile(r"</script", re.IGNORECASE)

_TEXT = ("title", "subtitle", "reference", "collection", "case_material", "case_diameter_text", "case_text",
         "dial_colour", "strap", "movement", "calibre", "complications", "year_text", "description")
_DECIMALS = ("case_diameter_mm", "thickness_mm", "power_reserve_h", "water_resistance_m")
_WHOLE = ("limited_to", "year_introduced", "year_discontinued")
_CHOICES = {
    "edition_type": {"regular": "regular", "limited": "limited", "unique": "unique", "unique or by commission": "unique",
                     "discontinued": "discontinued", "unknown": "unknown", "current collection": "regular",
                     "limited edition": "limited", "unique piece": "unique"},
    "production_status": {"in production": "in_production", "discontinued": "discontinued",
                          "unique or by commission": "unique_or_commission", "not confirmed": "not_confirmed"},
    "audience": {"men": "men", "ladies": "ladies", "unisex": "unisex", "unspecified": "unspecified"},
}
_RETAIL = ("retail_price_usd", "retail_price_original", "retail_currency", "retail_price_as_of_text", "retail_source_url")
_ESTIMATE = ("estimate_low_usd", "estimate_high_usd", "estimate_date", "estimate_basis", "estimate_sources",
             "estimate_data_points", "market_position", "note_scope")
_BASES = {"brand list price": "brand_list_price", "auction results": "auction_results",
          "dealer listings": "dealer_listings", "mixed": "mixed", "dealer asking prices": "dealer_listings",
          "dealer and market listings": "dealer_listings", "mixed sources": "mixed"}
# "In production 2026": the year says when somebody looked.
_YEAR_LOOKED = re.compile(r"(?<=^in production) \d{4}$")
_POSITIONS = {"above": "above", "around": "around", "below": "below"}
_SCOPES = {"this reference": "reference", "reference": "reference",
           "this model in all versions": "model", "model": "model"}
_PERMISSIONS = {"public image credited": "public_credited", "public credited": "public_credited", "cleared": "cleared",
                "not cleared": "not_cleared", "removed on request": "removed_on_request"}
# Never copied, whatever they say (guide A-1.6: no status, badge or percentage claim in any output).
_CLAIM_FIELDS = ("under_retail", "percent", "percentage", "percent_claim", "badge", "discount", "in_stock",
                 "availability", "authorised_dealer")
_VISIBILITY = {"active": "live", "live": "live", "published": "live", "draft": "hidden", "hidden": "hidden",
               "archived": "hidden"}
_PHOTO_FIELDS = {"image_credit": "credit", "image_permission": "permission", "image_source_url": "source_url"}
_WATCH_KEYS = {"handle", "brand", "status", "source_url", "images", "value_history", "value_history_source", "last_checked",
               *_TEXT, *_DECIMALS, *_WHOLE, *_CHOICES, *_RETAIL, *_ESTIMATE, *_CLAIM_FIELDS, *_PHOTO_FIELDS}
_ALIASES = {"name": "title", "ref": "reference"}

# The store's names -> the record's names (contract section 8). A theme file uses short keys to save room; its size (d),
# year (y) and photo (iu, wd) are read in _theme_item, and a metaobject's year and summary in normalize_metaobject.
_THEME_NAMES = {
    "h": "handle", "t": "title", "r": "reference", "c": "collection", "e": "edition_type", "ps": "production_status",
    "au": "audience", "m": "case_material", "dc": "dial_colour", "st": "strap", "mv": "movement", "cx": "complications",
    "n": "limited_to", "cs": "description", "of": "source_url", "lo": "estimate_low_usd", "hi": "estimate_high_usd",
    "ed": "estimate_date", "eb": "estimate_basis", "es": "estimate_sources", "dp": "estimate_data_points",
    "mp": "market_position", "rp": "retail_price_usd", "ra": "retail_price_as_of_text",
}
_METAOBJECT_NAMES = {"official_url": "source_url", "case": "description", "retail_price_as_of": "retail_price_as_of_text"}
_BRAND_NAMES = {"summary": "story", "production": "production_note"}
_ONE_YEAR = re.compile(r"(?:1[5-9]|20)\d\d")

# Brand fields, under the keys the brand loader reads (contract section 7). The flags are the owner's.
_BRAND_TEXT = {"name": "name", "country": "country", "origin": "origin", "founded": "founded", "founders": "founders",
               "ownership": "ownership", "story": "story", "why_collectible": "whyCollectible",
               "production_note": "productionNote", "website": "website", "instagram_handle": "instagramHandle",
               "data_source_note": "dataSourceNote", "seo_title": "seoTitle", "seo_description": "seoDescription"}
# The facts are linked in normalise_export; the last three are the store's own notes and are not copied (issue 96).
_BRAND_IGNORED = {"handle", "status", "watches", "watches_2", "facts", "link_verified", "content_status", "last_checked"}
# The store's own exclusion flags. brand-policy.json is what excludes; these are only reported.
_STORE_FLAGS = ("excluded", "ads_excluded")
_STORE_LINK = ("in_store_collection", "in_store_collection_id")


def _policy() -> tuple[set[str], set[str]]:
    data = json.loads(_POLICY.read_text(encoding="utf-8"))
    return set(data["excluded"]) | set(data["notZiBrand"]), set(data["noStockLink"])


def _snake(key: str) -> str:
    return re.sub(r"(?<=[a-z0-9])([A-Z])", r"_\1", key).lower()


def _fields(node: Mapping[str, Any]) -> dict[str, Any]:
    """A metaobject's ``fields`` list as a mapping under snake_case names."""
    pairs = node.get("fields") or []
    return {_snake(str(pair.get("key"))): pair.get("value") for pair in pairs if pair.get("value") not in (None, "")}


def _renamed(data: Mapping[str, Any], names: Mapping[str, str]) -> dict[str, Any]:
    """The data under the record's names. A field whose place is taken keeps its own name, so it is listed, not lost."""
    out = {key: value for key, value in data.items() if key not in names}
    for key, value in data.items():
        if key in names:
            out[names[key] if names[key] not in out else key] = value
    return out


def _year_name(value: Any) -> str:
    return "year_introduced" if _ONE_YEAR.fullmatch(_text(value)) else "year_text"


def _visibility(node: Mapping[str, Any], otherwise: str) -> str:
    """Whether the store shows this record. An export from before the status was asked for has only a status field."""
    if "capabilities" in node:
        status = ((node["capabilities"] or {}).get("publishable") or {}).get("status")
        return {"ACTIVE": "live", "DRAFT": "hidden"}.get(status, "unknown")
    return _VISIBILITY.get(_text(_fields(node).get("status")).lower(), otherwise)


def _loaded(value: Any) -> Any:
    """A list or object a metaobject holds as JSON text."""
    if isinstance(value, str) and value.lstrip().startswith(("[", "{")):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


def _is_rich_text(value: Any) -> bool:
    """Shopify's rich_text_field: a tree of nodes under a root."""
    return isinstance(value, Mapping) and value.get("type") == "root"


def _rich_words(node: Any) -> str:
    """The words of one rich-text node: text joins as it was written, and each block gets its own line."""
    if not isinstance(node, Mapping):
        return ""
    if node.get("type") == "text":
        return str(node.get("value") or "")
    parts = [_rich_words(child) for child in node.get("children") or []]
    if node.get("type") in ("root", "list"):
        return "\n".join(part for part in parts if part.strip())
    return "".join(parts)


def _text(value: Any) -> str:
    value = _loaded(value)
    if _is_rich_text(value):
        value = _rich_words(value)
    if isinstance(value, list):
        value = ", ".join(str(item).strip() for item in value if str(item).strip())
    if value is None or isinstance(value, (bool, dict)):
        return ""
    return str(value).strip()


def _number(value: Any, *, whole: bool = False) -> int | float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not 0 <= number < 1e12:
        return None
    if number.is_integer():
        return int(number)
    return None if whole else number


def _day(value: Any) -> str | None:
    found = _DAY.match(_text(value))
    return found.group(0) if found else None


@dataclass
class _Report:
    """The exception rows of one watch or brand."""

    brand: str | None
    handle: str | None
    rows: list[dict] = field(default_factory=list)

    def add(self, kind: str, name: str | None, reason: str, **more: Any) -> None:
        self.rows.append(exception_row(kind, self.brand, self.handle, name, reason, **more))

    def dropped(self, name: str, reason: str) -> None:
        self.add("dropped_value", name, reason)

    def words(self, data: Mapping[str, Any], name: str) -> str:
        """A field as plain text. A shape that holds no words is listed, never left out in silence."""
        value = _loaded(data.get(name))
        if isinstance(value, bool) or (isinstance(value, dict) and not _is_rich_text(value)):
            self.dropped(name, "this is not text, so it was not copied")
        return _text(value)

    def checked_text(self, name: str, value: str) -> str:
        """The text, or "" when it may not be copied. A description that quotes a price stays, and holds the watch."""
        found = claim_rows(self.brand, self.handle, name, value)
        self.rows.extend(found)
        return "" if any(row["field"] != claims.PRICE_IN_TEXT for row in found) else value


def _retail(data: Mapping[str, Any], record: dict, report: _Report) -> None:
    link = _text(data.get("retail_source_url"))
    prices = {key: _number(data[key]) for key in ("retail_price_usd", "retail_price_original") if key in data}
    if not prices and not link:
        return
    if not is_web_link(link) or any(value is None for value in prices.values()):
        report.dropped("retail_price", "a retail price needs a number and a web link to its source")
        return
    record.update(prices)
    record["retail_source_url"] = link
    for key in ("retail_currency", "retail_price_as_of_text"):
        if _text(data.get(key)):
            record[key] = _text(data[key])


def _estimate(data: Mapping[str, Any], record: dict, report: _Report) -> None:
    if not any(key in data for key in ("estimate_low_usd", "estimate_high_usd")):
        return
    listed = _loaded(data.get("estimate_sources"))
    # A metaobject holds several links as text, one on each line.
    listed = listed if isinstance(listed, list) else [line for line in str(listed or "").splitlines() if line.strip()]
    sources = [str(link).strip() for link in listed if is_web_link(str(link).strip())]
    if len(sources) != len(listed):
        report.dropped("estimate_sources", "a source of the estimate is not a web link")
    note = {
        "low_usd": _number(data.get("estimate_low_usd")),
        "high_usd": _number(data.get("estimate_high_usd")),
        "date": _day(data.get("estimate_date")),
        "basis": _BASES.get(_text(data.get("estimate_basis")).lower().replace("_", " ")),
        "sources": sources,
        "data_points": _number(data.get("estimate_data_points"), whole=True),
        "position": _POSITIONS.get(_text(data.get("market_position")).lower().split(" ")[0]),
        "scope": _SCOPES.get(_text(data.get("note_scope")).lower()),
    }
    if not sources or not note["date"] or not note["basis"] or (note["low_usd"] is None and note["high_usd"] is None):
        report.dropped("estimate", "an estimate needs a figure, a date, a basis and a web link to a source")
        return
    record["estimate"] = {key: value for key, value in note.items() if value is not None}


def _history(data: Mapping[str, Any], report: _Report) -> list[dict]:
    raw = _loaded(data.get("value_history"))
    if not raw:
        return []
    items = [{"year": year, "usd": usd} for year, usd in raw.items()] if isinstance(raw, dict) else raw
    default = _text(data.get("value_history_source"))
    points = []
    for item in items if isinstance(items, list) else [None]:
        year = _number(item.get("year"), whole=True) if isinstance(item, Mapping) else None
        usd = _number(item.get("usd")) if isinstance(item, Mapping) else None
        link = _text(item.get("source")) or default if isinstance(item, Mapping) else ""
        if year is None or not 1800 <= year <= 2100 or usd is None or not is_web_link(link):
            report.dropped("value_history", "the value history needs years, figures and a web link to its source")
            return []
        points.append({"year": year, "usd": usd, "source": link})
    return sorted(points, key=lambda point: point["year"])


def _images(data: Mapping[str, Any], report: _Report) -> list[dict]:
    raw = _loaded(data.get("images"))
    if not raw:
        return []
    photos = []
    lacking: set[str] = set()
    for item in raw if isinstance(raw, list) else [raw]:
        item = item if isinstance(item, Mapping) else {"url": item}
        url = _text(item.get("url") or item.get("src"))
        if url.startswith("gid:"):
            report.add("dropped_value", "images", "this photo is not in images.json", value=url)
            continue
        # Only the address can be judged offline; Shopify's own answer is checked when the photo row is saved.
        problem = image_link_problem(url, 200, "image/jpeg")
        if problem:
            report.dropped("images", problem)
            continue
        said = _text(item.get("permission"))
        permission = _PERMISSIONS.get(" ".join(re.findall("[a-z]+", said.lower())))
        if said and not permission:
            report.add("dropped_value", "images", "this photo permission is not one of the known states; held as not cleared",
                       value=said)
        photo = {"url": url, "permission": permission or "not_cleared"}
        for key in ("alt", "credit"):
            if _text(item.get(key)):
                photo[key] = _text(item[key])
        link = _text(item.get("source_url") or item.get("sourceUrl"))
        if is_web_link(link):
            photo["source_url"] = link
        if item.get("fill_frame") is True:
            photo["fill_frame"] = True
        photos.append(photo)
        if permission in (None, "public_credited", "cleared"):
            lacking.update(name for name, there in (("permission", said), ("credit", "credit" in photo),
                                                    ("source_url", "source_url" in photo)) if not there)
    for name in sorted(lacking):
        report.add("hidden_photo", name, "no page shows a photo without a permission, a credit and a source link (R9)")
    return photos


def _record(data: Mapping[str, Any], *, handle: str, brand: str, source: str | None,
            visibility: str) -> tuple[dict | None, list[dict]]:
    report = _Report(brand, handle)
    data = {_ALIASES.get(key, key): value for key, value in data.items()}
    if not _HANDLE.fullmatch(handle):
        report.add("rejected_watch", "handle", "the watch has no usable handle", value=handle or None)
        return None, report.rows

    record: dict[str, Any] = {"handle": handle, "brand": brand}
    if source:  # a record copied from Shopify keeps where it came from
        record.update(source_handle=handle, shopify_source=source)
    for name in _TEXT:
        value = report.words(data, name)
        if value:
            value = report.checked_text(name, value)
        if value:
            record[name] = value
    if "title" not in record:
        if "reference" not in record:
            report.add("rejected_watch", "title", "the watch has neither a name nor a reference")
            return None, report.rows
        record["title"] = record["reference"]
    record["hold_reasons"] = [claims.HOLD_TEXT] if claims.quotes_a_price(_text(data.get("description"))) else []

    for names, whole in ((_DECIMALS, False), (_WHOLE, True)):
        for name in names:
            if name in data:
                number = _number(data[name], whole=whole)
                if number is None:
                    report.dropped(name, "not a number that can be stored")
                else:
                    record[name] = number
    for name, choices in _CHOICES.items():
        value = report.words(data, name)
        if value:
            choice = choices.get(_YEAR_LOOKED.sub("", value.lower().replace("_", " ")))
            if choice:
                record[name] = choice
            else:
                report.dropped(name, "not one of the known choices")

    link = report.words(data, "source_url")
    if link:
        if is_web_link(link):
            record["source_url"] = link
        else:
            report.dropped("source_url", "not a web link")
    if "last_checked" in data:
        day = _day(data["last_checked"])
        if day:
            record["last_checked"] = day
        else:
            report.dropped("last_checked", "not a date")
    _retail(data, record, report)
    _estimate(data, record, report)
    label = _text(data.get("market_position"))
    if label:
        reason = "says where the market sits against retail; the owner decides"
        report.add("claim", claims.RETAIL_LABEL, reason, value=label, wording=label)
    record["value_history"] = _history(data, report)
    record["images"] = _images(data, report)
    record["price_points"] = []
    if source:
        record["shopify_visibility"] = visibility

    for name in _CLAIM_FIELDS:
        if name in data:
            report.add("claim", name, "a status, badge or percentage field; the owner decides", wording=_text(data[name]) or None)
    for name in sorted(set(data) - _WATCH_KEYS):
        report.add("unknown_field", name, "this field is not copied: nothing says what it is")
    return record, report.rows


def normalize_item(data: Mapping[str, Any], *, handle: str, brand: str) -> tuple[dict | None, list[dict]]:
    """One watch from any other source (the brand importers), under the same rules; record keys in, a record out."""
    return _record(data, handle=handle, brand=brand, source=None, visibility="unknown")


def _store_photos(data: Mapping[str, Any], handle: str, files: Mapping[str, Mapping[str, str]]) -> list[dict]:
    """The photos of one metaobject watch: each id looked up, with the credit, permission and source the watch gives them."""
    shared = {key: data[name] for name, key in _PHOTO_FIELDS.items() if _text(data.get(name))}
    photos = []
    for item in _photo_items(data.get("images")):
        found = files.get(_text(item.get("url")), {})
        photo = {**shared, **item, **found}
        if photo.get("alt") == handle:  # the store kept the watch's handle there; it describes nothing to a reader
            del photo["alt"]
        photos.append(photo)
    return photos


def normalize_metaobject(node: Mapping[str, Any], *, brands: Mapping[str, str], visibility_of: Mapping[str, str] | None = None,
                         files: Mapping[str, Mapping[str, str]] | None = None) -> tuple[dict | None, list[dict]]:
    """One ``zi_watch`` record. ``brands`` maps what a watch may call its brand (id or handle) to the brand's handle, and
    ``files`` the id of an image file to its address."""
    data = _fields(node)
    handle = str(node.get("handle") or "")
    brand = brands.get(_text(data.get("brand")))
    if brand is None:
        return None, [exception_row("rejected_watch", None, handle, "brand", "the watch names no brand in the export")]
    data = _renamed(data, {**_METAOBJECT_NAMES, "year": _year_name(data.get("year"))})
    lines = [line.strip() for line in _text(data.get("summary")).splitlines() if line.strip()]
    if lines and not {"collection", "subtitle"} & set(data):
        data.update(zip(("collection", "subtitle"), lines))
        if len(lines) <= 2:
            del data["summary"]  # with a third line it stays, and is listed
    if data.get("images"):
        data["images"] = _store_photos(data, handle, files or {})
    return _record(data, handle=handle, brand=brand, source="metaobject",
                   visibility=_visibility(node, (visibility_of or {}).get(brand, "unknown")))


def _span_end(text: str, start: int) -> int:
    """Where the list opening at ``start`` ends, even when it is not valid JSON.

    It never runs past its script tag, quoted or not: a browser ends the script there too. A quote still open at the end
    of its line is a stray one (12" dial), so the walk goes back and reads past it; else it would hide the brackets.
    """
    depth, quote, opened, position = 0, "", start, start
    while position < len(text):
        if _SCRIPT_END.match(text, position):
            break
        char = text[position]
        if quote:
            if char == "\\" and text[position + 1 : position + 2] != "<":
                position += 1
            elif char == quote:
                quote = ""
            elif char == "\n":
                quote, position = "", opened
        elif char in "\"'":
            quote, opened = char, position
        elif char in "[{":
            depth += 1
        elif char in "]}":
            depth -= 1
            if depth == 0:
                return position + 1
        position += 1
    return position


def _data_lists(text: str) -> tuple[list[dict], list[int]]:
    """Every object in a list written as JSON in a theme file, and where each list that lost something starts."""
    decoder = json.JSONDecoder()
    found: list[dict] = []
    broken: list[int] = []
    position = 0
    while True:
        start = text.find("[", position)
        if start < 0:
            return found, broken
        try:
            value, end = decoder.raw_decode(text, start)
        except ValueError:
            if _OBJECT_LIST.match(text, start):
                # Its inside is not searched: an inner list (a watch's images) would be taken for a list of watches.
                broken.append(start)
                position = _span_end(text, start)
            else:
                position = start + 1
            continue
        objects = [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []
        if objects:
            found.extend(objects)
            if len(objects) != len(value):
                broken.append(start)
            position = end
        else:
            position = start + 1


def _photo_items(value: object) -> list[dict]:
    """The photos of one watch as the source has them, each as an object."""
    raw = _loaded(value)
    items = raw if isinstance(raw, list) else [raw] if raw else []
    return [dict(item) if isinstance(item, Mapping) else {"url": item} for item in items]


def _completed(data: dict, base: brand_bases.Base) -> dict:
    """The watch with its short links made whole and the brand's photo credit where a photo has none of its own."""
    data = dict(data)
    photos = _photo_items(data.get("images"))
    for photo in photos:
        photo["url"] = brand_bases.join(base.photos, _text(photo.get("url") or photo.get("src")))
        if base.credit and not _text(photo.get("credit")):
            photo["credit"] = base.credit
    if photos:
        data["images"] = photos
    if isinstance(data.get("source_url"), str):
        data["source_url"] = brand_bases.join(base.links, data["source_url"].strip())
    return data


def _theme_items(text: str) -> tuple[list[dict], list[int]]:
    """The watches of one theme file under the record's names, and where each list that lost something starts."""
    items, broken = _data_lists(text)
    return [_theme_item(item) for item in items], broken


def _theme_item(item: Mapping[str, Any]) -> dict[str, Any]:
    data = {_snake(str(key)): value for key, value in item.items() if value not in (None, "")}
    size = "case_diameter_mm" if _number(data.get("d")) is not None else "case_diameter_text"
    data = _renamed(data, {**_THEME_NAMES, "d": size, "y": _year_name(data.get("y"))})
    fills = data.pop("wd", None)
    if "iu" in data:
        fills = fills is True or (not isinstance(fills, bool) and _text(fills).lower() not in ("", "0", "false"))
        photos = [{**photo, "fill_frame": fills} for photo in _photo_items(data.pop("iu"))]
        data["images"] = [*_photo_items(data.get("images")), *photos]
    return data


def snippets(root: Path) -> dict[str, str]:
    """The text of each brand's theme file."""
    return {path.stem.removeprefix("zi-data-"): path.read_text(encoding="utf-8")
            for path in sorted((root / "theme" / "snippets").glob("zi-data-*.liquid"))}


def brand_handles(root: Path) -> set[str]:
    """Every brand the export knows: by its record or by its theme file."""
    return {str(node.get("handle")) for node in _nodes(root, "zi_brand") if node.get("handle")} | set(snippets(root))


def short_links(root: Path) -> dict[str, tuple[list[str], list[str]]]:
    """The short photo links and page links in each brand's theme file: what needs a link base."""
    def short(values: Iterable[object]) -> list[str]:
        words = (_text(value) for value in values)
        return [word for word in words if word and brand_bases.join("https://x.example/", word) != word]

    found = {}
    for brand, text in snippets(root).items():
        items = _theme_items(text)[0]
        found[brand] = (short(photo.get("url") or photo.get("src") for item in items for photo in _photo_items(item.get("images"))),
                        short(item.get("source_url") for item in items if isinstance(item.get("source_url"), str)))
    return found


def normalize_snippet(text: str, brand: str, *, visibility: str = "unknown",
                      base: brand_bases.Base = brand_bases.Base()) -> tuple[list[dict], list[dict]]:
    """The watches of one theme data file (``snippets/zi-data-<brand>.liquid``)."""
    items, broken = _theme_items(text)
    if not items and not broken:
        reason = "no watch list could be read from this brand's theme file"
        return [], [exception_row("unreadable_file", brand, None, None, reason, watch_count=None)]
    records: list[dict] = []
    reason = "a list of watches in this theme file could not be read, in whole or in part"
    rows = [exception_row("unreadable_file", brand, None, None, reason, watch_count=None,
                          value=f"line {text.count(chr(10), 0, start) + 1}") for start in broken]
    for data in items:
        record, found = _record(_completed(data, base), handle=_text(data.get("handle")), brand=brand, source="theme_file",
                                visibility=visibility)
        rows.extend(found)
        if record:
            records.append(record)
    return records, rows


def _facts(facts: Iterable[Mapping[str, Any]], report: _Report) -> list[dict]:
    kept = []
    for node in facts:
        data = _fields(node)
        label, value = _text(data.get("label")), _text(data.get("value"))
        statement = _text(data.get("statement")) or (f"{label}: {value}" if label and value else value)
        link = _text(data.get("source_url"))
        if not statement or not is_web_link(link):
            report.dropped("facts", "a fact needs words and a web link to its source")
            continue
        if report.checked_text("facts", statement):
            kept.append({"statement": statement, "sourceUrl": link})
    return kept


def normalize_brand(node: Mapping[str, Any], *, facts: Iterable[Mapping[str, Any]]) -> tuple[dict | None, list[dict]]:
    """One ``zi_brand`` record with its facts, under the keys the brand loader reads."""
    data = _renamed(_fields(node), _BRAND_NAMES)
    handle = str(node.get("handle") or "")
    report = _Report(handle, None)
    if not _HANDLE.fullmatch(handle) or not _text(data.get("name")):
        report.add("rejected_brand", "name", "the brand record has no usable handle or no name", watch_count=None)
        return None, report.rows
    brand: dict[str, Any] = {"handle": handle, "sourceHandle": handle, "shopifySource": "metaobject",
                             "shopifyVisibility": _visibility(node, "unknown")}
    for name, key in _BRAND_TEXT.items():
        value = report.words(data, name)
        if value:
            value = value if name == "name" else report.checked_text(name, value)
        if value:
            brand[key] = value
    link = next((_text(data[key]) for key in _STORE_LINK if _text(data.get(key))), "")
    if link:
        if handle in _policy()[1]:
            report.add("dropped_value", "in_store_collection", "this brand never gets a stock link", value=link)
        else:
            brand["inStoreCollectionId"] = link
    tier = report.words(data, "tier")
    if tier:
        brand["tier"] = tier
        reason = "copied when the brand is created; after that only the owner changes it"
        report.add("owner_field", "tier", reason, value=tier, watch_count=None)
    if "under_retail" in data:
        report.add("claim", "under_retail", "a badge; the owner decides", wording=_text(data["under_retail"]) or None)
    for name in _STORE_FLAGS:
        value = report.words(data, name)
        if value and value.lower() not in ("false", "0"):
            report.add("owner_field", name, "the store sets this flag; the owner decides what it means for the brand",
                       value=value, watch_count=None)
    handled = {*_BRAND_TEXT, *_STORE_LINK, *_STORE_FLAGS, *_BRAND_IGNORED, "tier", "under_retail"}
    for name in sorted(set(data) - handled):
        report.add("unknown_field", name, "this field is not copied: nothing says what it is", watch_count=None)
    brand["facts"] = _facts(facts, report)
    return brand, report.rows


@dataclass
class Result:
    brands: list[dict]
    records: list[dict]
    rows: list[dict]


def _nodes(root: Path, kind: str) -> list[dict]:
    path = root / "metaobjects" / f"{kind}.jsonl"
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _image_files(root: Path) -> dict[str, dict[str, str]]:
    """The address and the alternative text of every image file, by its id."""
    path = root / "images.json"
    listed = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []
    files = {}
    for item in listed:
        url = _text((item.get("image") or {}).get("url"))
        if url:
            files[str(item.get("id"))] = {"url": url, **({"alt": item["alt"]} if _text(item.get("alt")) else {})}
    return files


def _shows_the_badge(record: Mapping[str, Any]) -> bool:
    """The old brand page put its badge on every watch but the discontinued and the unique ones."""
    return (record.get("edition_type") not in ("discontinued", "unique")
            and record.get("production_status") not in ("discontinued", "unique_or_commission"))


def _page_claims(pages: Mapping[str, str], records: Iterable[Mapping[str, Any]]) -> list[dict]:
    """The badge and the percentage each saved brand page shows, with how many of its watches showed them."""
    shown = Counter(record["brand"] for record in records if _shows_the_badge(record))
    rows = []
    for brand, text in sorted(pages.items()):
        marks = brand_bases.page_marks(text)
        if marks.badge:
            rows.append(exception_row("claim", brand, None, claims.RETAIL_BADGE, "a badge; the owner decides",
                                      wording="Under retail", watch_count=shown[brand]))
        percent = marks.percent.rstrip("% ")
        if percent not in ("", "0", "false"):
            rows.append(exception_row("claim", brand, None, claims.PERCENT_BELOW, "a percentage; the owner decides",
                                      value=percent, wording=f"{percent}% below MRP", watch_count=shown[brand]))
    return rows


def _price_point(node: Mapping[str, Any]) -> tuple[str, dict | None]:
    data = _fields(node)
    currency = _text(data.get("currency")).upper()
    # Never converted here: an amount counts only when it is already in US dollars.
    amount = _number(data.get("amount_usd") if "amount_usd" in data else data.get("amount") if currency == "USD" else None)
    point = {"kind": _text(data.get("kind")).lower().replace(" ", "_"), "amount_usd": amount,
             "date": _day(data.get("date")), "source_url": _text(data.get("source_url"))}
    whole = (point["kind"] in ("auction", "dealer_listing", "brand_list_price") and amount is not None and point["date"]
             and is_web_link(point["source_url"]))
    return _text(data.get("watch")), point if whole else None


def _merged(rows: Iterable[dict]) -> list[dict]:
    """Counted rows of one kind, brand and field become one row, and the whole list gets a fixed order."""
    counted: dict[tuple, dict] = {}
    kept = []
    for row in rows:
        if row["kind"] in ("unknown_field", "hidden_photo") and row["watch_count"] is not None:
            key = (row["kind"], row["brand"], row["field"])
            if key in counted:
                counted[key]["watch_count"] += row["watch_count"]
                continue
            row = {**row, "handle": None}
            counted[key] = row
        kept.append(row)
    order = ("kind", "brand", "handle", "field", "value", "wording", "reason")
    return sorted(kept, key=lambda row: tuple(row[name] or "" for name in order))


def normalise_export(root: str | Path, *, pages: str | Path | None = None) -> Result:
    """Read one export folder. Raises ValueError when the folder is not an export.

    ``pages`` is a folder of saved brand pages: each says how its short links start and which claims it shows (brand_bases.py).
    """
    root = Path(root)
    if not (root / "manifest.json").is_file():
        raise ValueError(f"{root} has no manifest.json: not an export folder")
    excluded = _policy()[0]
    brand_nodes, fact_nodes = _nodes(root, "zi_brand"), _nodes(root, "zi_fact")
    fact_ids = {str(fact.get("id")) for fact in fact_nodes}
    saved = brand_bases.read_pages(pages, brand_handles(root)) if pages is not None else None

    refs: dict[str, str] = {}
    brands: dict[str, dict] = {}
    rows: list[dict] = []
    used_facts: set[int] = set()
    for node in brand_nodes:
        handle = str(node.get("handle") or "")
        refs[handle] = refs[str(node.get("id"))] = handle
        if handle in excluded:
            continue
        # A brand lists the ids of its facts; a fact may also name its brand.
        listed = _loaded(_fields(node).get("facts"))
        listed = [str(item) for item in listed] if isinstance(listed, list) else []
        own = [at for at, fact in enumerate(fact_nodes)
               if str(fact.get("id")) in listed or refs.get(_text(_fields(fact).get("brand"))) == handle]
        rows.extend(exception_row("dropped_value", handle, None, "facts_list", "the brand lists a fact that is not in the export",
                                  value=item, watch_count=None) for item in listed if item not in fact_ids)
        brand, found = normalize_brand(node, facts=[fact_nodes[at] for at in own])
        rows.extend(found)
        if brand:
            brands[handle] = brand
            used_facts.update(own)

    for at, fact in enumerate(fact_nodes):
        if at not in used_facts:
            ref = _text(_fields(fact).get("brand"))
            rows.append(exception_row("dropped_value", refs.get(ref), str(fact.get("handle") or ""), "facts",
                                      "no brand in the output uses this fact", value=ref or None))

    visibility = {handle: brand["shopifyVisibility"] for handle, brand in brands.items()}
    candidates: list[dict] = []
    watch_nodes = _nodes(root, "zi_watch")
    files = _image_files(root)
    for node in watch_nodes:
        record, found = normalize_metaobject(node, brands=refs, visibility_of=visibility, files=files)
        rows.extend(found)
        if record:
            candidates.append(record)
    texts = snippets(root)
    bases, unproven = brand_bases.for_export(root, short_links(root), saved, texts)
    rows.extend(exception_row("dropped_value", brand_handle, None, "link_base", reason, value=address, watch_count=None)
                for brand_handle, reason, address in unproven)
    for brand_handle, text in texts.items():
        records, found = normalize_snippet(text, brand_handle, visibility=visibility.get(brand_handle, "unknown"),
                                           base=bases.get(brand_handle, brand_bases.Base()))
        rows.extend(found)
        candidates.extend(records)

    taken: dict[str, dict] = {}
    skipped = {handle: 0 for handle in refs.values() if handle in excluded}
    for record in candidates:
        brand_handle, handle = record["brand"], record["handle"]
        if brand_handle in excluded:
            skipped[brand_handle] = skipped.get(brand_handle, 0) + 1
        elif brand_handle not in brands:
            rows.append(exception_row("rejected_watch", brand_handle, handle, "brand", "its brand has no brand record"))
        elif handle in taken:
            rows.append(exception_row("duplicate", brand_handle, handle, None, "another watch already has this handle"))
        else:
            taken[handle] = record
    for brand_handle, count in skipped.items():
        reason = "an excluded brand is never imported or shown"
        rows.append(exception_row("excluded_brand", brand_handle, None, None, reason, watch_count=count))

    rows.extend(_page_claims(saved or {}, taken.values()))

    # A real export names the watch by its metaobject id, not by its handle.
    handle_of = {str(node.get("id")): str(node.get("handle") or "") for node in watch_nodes}
    for node in _nodes(root, "zi_price_point"):
        watch, point = _price_point(node)
        record = taken.get(handle_of.get(watch, watch))
        if record is None or point is None:
            reason = "a price point needs a watch in the export, a kind, US dollars, a date and a web link"
            rows.append(exception_row("dropped_value", record["brand"] if record else None, str(node.get("handle") or ""),
                                      "price_point", reason))
        else:
            record["price_points"].append(point)

    return Result(
        brands=[brands[handle] for handle in sorted(brands)],
        records=sorted(taken.values(), key=lambda record: (record["brand"], record["handle"])),
        rows=_merged(rows),
    )


def write_jsonl(path: Path, items: Iterable[dict]) -> None:
    lines = "".join(json.dumps(item, ensure_ascii=False, sort_keys=True) + "\n" for item in items)
    path.write_bytes(lines.encode("utf-8"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.migrate.normalize", description=__doc__.split("\n")[0])
    parser.add_argument("--export", required=True, help="the export folder (data/export/<date>)")
    parser.add_argument("--out", required=True, help="where the three files are written")
    parser.add_argument("--pages", help="a folder of saved brand pages: link bases, badges, percentages")
    args = parser.parse_args(argv)
    try:
        result = normalise_export(args.export, pages=args.pages)
    except (OSError, ValueError) as error:
        print(f"nothing was written: {error}", file=sys.stderr)
        return 1
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    write_jsonl(out / "brands.jsonl", result.brands)
    write_jsonl(out / "records.jsonl", result.records)
    claims.write_exceptions(out / "exceptions.csv", result.rows)
    held = sum(1 for record in result.records if record["hold_reasons"])
    print(f"brands {len(result.brands)}, watches {len(result.records)} (held {held}), exception rows {len(result.rows)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
