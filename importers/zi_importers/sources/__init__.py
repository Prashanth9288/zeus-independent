"""One module for each kind of source (PRD PIPE-1). A kind is added by listing it here.

Each module has ``NEEDS`` ("urls" or "file"), ``check(links, fields, photos)``, ``source_hosts(brand)`` (the hosts its
Sources row may name) and ``collect(brand, fetch) -> base.Collected``.
"""

from __future__ import annotations

from zi_importers.sources import csv_import, html_pages, json_endpoint, products_json, wayback

KINDS = {"html_pages": html_pages, "wayback": wayback, "csv": csv_import, "products_json": products_json, "json_endpoint": json_endpoint}
