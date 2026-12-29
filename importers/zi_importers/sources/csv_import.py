"""A CSV file from the owner or a brand (PIPE-1, ADM-2).

A column named like a record key is read as that key; ``[fields]`` can name other headings instead. A column that is not
read is listed. A file is never taken to be the whole catalogue, so nothing is reported missing because of it.
"""

from __future__ import annotations

import csv
import io

from zi_importers.migrate.claims import exception_row
from zi_importers.sources.base import Collected, Item, text_value

NEEDS = "file"
_COLUMNS = ("title", "reference", "collection", "case_material", "case_diameter_mm", "case_diameter_text", "case_text",
            "thickness_mm", "dial_colour", "strap", "movement", "calibre", "power_reserve_h", "water_resistance_m",
            "complications", "limited_to", "year_introduced", "year_discontinued", "year_text", "edition_type",
            "production_status", "audience", "retail_price_original", "retail_price_as_of_text", "retail_currency",
            "retail_source_url", "source_url")


def check(links: dict, fields: dict, photos: dict) -> None:
    if links or photos:
        raise ValueError("a csv source takes no [links] and no [photos]")


def source_hosts(brand) -> tuple[str, ...]:
    return ()  # the row only says who supplied the file


def collect(brand, fetch) -> Collected:
    if brand.file.stat().st_size > brand.max_bytes:
        raise ValueError(f"{brand.file.name} is larger than max_bytes")
    reader = csv.DictReader(io.StringIO(brand.file.read_text(encoding="utf-8-sig"), newline=""))
    headings = [name for name in (reader.fieldnames or []) if name]
    mapping = {key: name for name in headings if (key := name.strip().lower().replace(" ", "_")) in _COLUMNS}
    mapping.update(brand.fields)
    absent = sorted(set(mapping.values()) - set(headings))
    if absent:
        raise ValueError(f"the file has no column named: {', '.join(absent)}")
    if "title" not in mapping and "reference" not in mapping:
        raise ValueError("the file needs a title or reference column")

    result = Collected(complete=False)
    used = set(mapping.values())
    unread = {name: 0 for name in headings if name not in used and name.strip().lower() != "brand"}
    for number, row in enumerate(reader, start=2):
        if not any(str(value or "").strip() for value in row.values()):
            continue
        other = next((str(row[name]).strip() for name in headings if name.strip().lower() == "brand" and row[name]), "")
        if other and other != brand.brand:
            result.problems.append((f"line {number}", f"the row is for {other}, not {brand.brand}"))
            continue
        for name in unread:
            unread[name] += bool(str(row[name] or "").strip())
        data = dict(brand.constants)
        for key, name in mapping.items():
            value = text_value(key, row[name])
            if value is not None:
                data[key] = value
        result.items.append(Item(data=data, url=str(data.get("source_url", ""))))
    for name, count in unread.items():
        reason = "this column is not copied: nothing says what it is, or it holds prose"
        result.rows.append(exception_row("unknown_field", brand.brand, None, name, reason, watch_count=count))
    return result
