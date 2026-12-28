"""Claims (A-1.6): what a text claims, whether it quotes a price, and ``exceptions.csv``.

Nothing found here is ever copied into the output as a claim: the owner reads it in exceptions.csv and decides. The word
lists are written from the guide and the PRD (no status, badge or percentage claim; hold a watch whose description quotes
a price). They have not been checked against the real store's wording, so a claim worded another way can slip through;
A-1.11 checks the real export.
"""

from __future__ import annotations

import csv
import io
import os
import re
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

__all__ = ["EXCEPTION_COLUMNS", "HOLD_TEXT", "PERCENT_BELOW", "PRICE_IN_TEXT", "RETAIL_BADGE", "RETAIL_LABEL", "claim_rows",
           "exception_row", "page_claims", "quotes_a_price", "write_exceptions"]

# Exactly these words, in TypeScript (the rule tests), in contract C5 of team/contracts/data-model.md and here: B's save
# hook shows them to the owner, and A-1.10's loader sends them with a watch that quotes a price nobody has checked yet.
HOLD_TEXT = "description quotes a price not yet checked"

# The claims the reconcile step counts (contract C2, section 8): the ``field`` of a row whose ``kind`` is "claim".
RETAIL_BADGE, PERCENT_BELOW = "under_retail_badge", "percent_below_retail"  # one row for each brand page
RETAIL_LABEL, PRICE_IN_TEXT = "retail_position_label", "price_in_text"  # one row for each watch

# Contract C2: the columns of exceptions.csv, in this order. One row is one thing the owner must look at.
EXCEPTION_COLUMNS = ("kind", "brand", "handle", "field", "value", "reason", "wording", "watch_count")
_COUNT_COLUMN = "watch_count"

# An amount: digits with , . or ' between them (the Swiss write 12'500), or a space before a group of three.
_AMOUNT = r"\d(?:[\d,.'\u2019]|\s(?=\d{3}\b))*"
_SIGN = r"[$\u20ac\u00a3\u20b9\u00a5]"
_CODE = r"(?:USD|EUR|CHF|GBP|INR|JPY|AED|HKD|SGD|AUD|CAD|CNY)"

_PRICES = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        # A sign or a currency before the amount, then after it.
        rf"{_SIGN}\s?{_AMOUNT}",
        rf"(?:\b(?:{_CODE}|Rs\.?|SFr\.?)|\bFr\.)\s?{_AMOUNT}",
        rf"\b{_AMOUNT}\s?{_SIGN}",
        rf"\b{_AMOUNT}[-\u2013\u2014]?\s?"
        r"(?:(?:USD|EUR|CHF|GBP|INR|JPY|AED|SFr|lakhs?|crores?|dollars|euros|(?:swiss\s+)?francs|rupees)\b|Fr\.)",
        # A price word, then a number. "45k" counts, "18k gold" is the metal.
        r"\b(?:price|prices|priced|retails?|retailed|msrp|mrp|rrp|costs?)\b[^.!?]{0,40}?"
        r"(?:\d{1,3}(?:[, '\u2019]\d{3})+|\d{3,}|\d{1,3}(?:\.\d+)?\s?k\b(?!\s*(?:\w+\s+)?gold))",
        r"\basking\s+(?:(?:price|of|is|about|around)\s+){0,2}\d{1,3}(?:[,.'\u2019]\d{3})*\s?k?\b",
    )
)

_CLAIMS = {
    kind: re.compile(pattern, re.IGNORECASE)
    for kind, pattern in {
        "under_retail": r"\b(?:under|below|less\s+than)\s+(?:the\s+)?(?:retail|list\s+price|msrp|mrp|rrp)\b",
        "percentage": r"\b\d{1,3}\s?(?:%|percent\b)\s*(?:off|under|below|less|discount|cheaper|saving)\w*"
        r"|\b(?:discount|save|saving)\w*\b[^.!?]{0,15}?\d{1,3}\s?(?:%|percent\b)",
        "dealer": r"\b(?:authori[sz]ed\s+(?:dealer|retailer|reseller)|official\s+(?:dealer|retailer|partner))\b",
        "availability": r"\b(?:in\s+stock|available\s+now|ready\s+to\s+ship|in[- ]store\s+now)\b",
    }.items()
}


def _price_wording(text: object) -> str | None:
    if not isinstance(text, str):
        return None
    for pattern in _PRICES:
        found = pattern.search(text)
        if found:
            return found.group(0).strip(" ,.")
    return None


def quotes_a_price(text: object) -> bool:
    """True when the text names an amount of money."""
    return _price_wording(text) is not None


def page_claims(text: object) -> list[tuple[str, str]]:
    """The status, badge and percentage claims a text makes, as (kind, the words that make it)."""
    if not isinstance(text, str):
        return []
    found = ((kind, pattern.search(text)) for kind, pattern in _CLAIMS.items())
    return [(kind, match.group(0).strip()) for kind, match in found if match]


def exception_row(kind: str, brand: str | None, handle: str | None, field: str | None, reason: str, *,
                  value: str | None = None, wording: str | None = None, watch_count: int | None = 1) -> dict[str, Any]:
    """One row of exceptions.csv, with every column of contract C2."""
    return {"kind": kind, "brand": brand, "handle": handle, "field": field, "value": value, "reason": reason,
            "wording": wording, "watch_count": watch_count}


def claim_rows(brand: str | None, handle: str | None, field: str, text: object) -> list[dict[str, Any]]:
    """The rows one text field needs: one for a quoted price and one for each kind of claim.

    A description that quotes a price is copied and holds its watch; any other text that does is left out.
    """
    rows = []
    price = _price_wording(text)
    if price and field == "description":
        rows.append(exception_row("claim", brand, handle, PRICE_IN_TEXT, HOLD_TEXT, wording=price))
    elif price:
        rows.append(exception_row("dropped_value", brand, handle, field, "quotes a price, so it was left out", wording=price))
    for kind, wording in page_claims(text):
        reason = f"makes a {kind.replace('_', ' ')} claim; left out until the owner confirms it"
        rows.append(exception_row("claim", brand, handle, field, reason, wording=wording))
    return rows


def write_exceptions(path: str | os.PathLike[str], rows: Iterable[Mapping[str, Any]]) -> None:
    """Write ``exceptions.csv``: the header, then one line per row, in the order given.

    Every row must have exactly the columns of ``EXCEPTION_COLUMNS``. A text column holds text or None (an empty cell);
    ``watch_count`` holds a whole number from 0 up, or None. Anything else is refused, so a number or a list is never
    turned into text quietly. All rows are checked before a byte is written, and the file is replaced whole, so a refused
    row leaves an earlier file as it was and never leaves half a file. A cell is written exactly as given (never
    rewritten), UTF-8 without a byte-order mark, plain line breaks.
    """
    checked = [_checked(number, row) for number, row in enumerate(rows, start=1)]
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(EXCEPTION_COLUMNS)
    for row in checked:
        writer.writerow(["" if row[column] is None else row[column] for column in EXCEPTION_COLUMNS])

    target = Path(path)
    partial = target.with_name(target.name + ".partial")
    try:
        partial.write_bytes(buffer.getvalue().encode("utf-8"))
        os.replace(partial, target)
    finally:
        partial.unlink(missing_ok=True)


def _checked(number: int, row: object) -> Mapping[str, Any]:
    if not isinstance(row, Mapping):
        raise ValueError(f"exceptions row {number} is not a mapping of column names to cells")
    missing = [column for column in EXCEPTION_COLUMNS if column not in row]
    if missing:
        raise ValueError(f"exceptions row {number} has no value for the column {', '.join(missing)} (use None for empty)")
    extra = sorted(str(key) for key in row if key not in EXCEPTION_COLUMNS)
    if extra:
        raise ValueError(f"exceptions row {number} has a column that contract C2 does not have: {', '.join(extra)}")
    for column in EXCEPTION_COLUMNS:
        cell = row[column]
        if cell is None:
            continue
        if column == _COUNT_COLUMN:
            if isinstance(cell, bool) or not isinstance(cell, int) or cell < 0:
                raise ValueError(f"exceptions row {number}: {column} must be a whole number from 0 up, or None")
        elif not isinstance(cell, str):
            raise ValueError(f"exceptions row {number}: {column} must be text or None")
    return row
