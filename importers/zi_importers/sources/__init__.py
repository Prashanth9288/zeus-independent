"""One module for each kind of source (PRD PIPE-1). A kind is added by listing it here."""

from __future__ import annotations

from zi_importers.sources import html_pages

# kind -> module with check(links, fields, photos) and collect(brand, fetch) -> base.Collected
KINDS = {"html_pages": html_pages}
