"""Claims (A-1.6): the part of this module that the guide fully specifies.

Done here: the hold text and ``write_exceptions``, which writes ``exceptions.csv`` with the eight columns of contract C2.

NOT done here, on purpose: ``page_claims``, ``quotes_a_price`` and ``claim_rows``. The guide only names them. What a page,
a claim or a price quote looks like is written in Plan v2 Task 12 and in the saved Shopify samples, and neither is on the
machine this was built on. Writing them from the names alone would be guessing, and a wrong guess here puts a price or a
badge claim on a live brand page. They are added in the first session that has the samples (see the A-1.6 evidence file).
"""

from __future__ import annotations

import csv
import io
import os
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

__all__ = ["EXCEPTION_COLUMNS", "HOLD_TEXT", "write_exceptions"]

# Exactly these words, in TypeScript (the rule tests), in contract C5 of team/contracts/data-model.md and here: B's save
# hook shows them to the owner, and A-1.10's loader sends them with a watch that quotes a price nobody has checked yet.
HOLD_TEXT = "description quotes a price not yet checked"

# Contract C2: the columns of exceptions.csv, in this order. One row is one thing the owner must look at.
EXCEPTION_COLUMNS = ("kind", "brand", "handle", "field", "value", "reason", "wording", "watch_count")
_COUNT_COLUMN = "watch_count"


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
