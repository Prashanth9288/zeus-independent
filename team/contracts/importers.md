# Importers contract (A-5.1)

Writer: Person A. Reader: Person B (import preview, scheduler, market-note writer). **Agreed as a whole by the owner on
29 Dec 2026 (issue 96); Person B agrees by approving the pull request that says so.** A change arrives only by a pull request
from Person A.

All commands run from `importers/` (`uv run --directory importers python -m ...`). Files under `data/` are git-ignored.

## 1. Brand importer

```
python -m zi_importers.runner --config configs/<brand>.toml [--saved <folder>] [--runs data/runs]
python -m zi_importers.runner --apply-run <import run id> [--runs data/runs]
```

Needs `PAYLOAD_SYSTEM_API_KEY` and `ZI_SERVER_URL`. `--saved` reads saved pages (`pages.json` maps each address to a
file) and asks no site anything. A run made from saved pages is written only to an admin on this computer
(localhost, 127.0.0.1 or [::1]); against any other it is refused before anything is read or written.

Before a run: the brand is loaded, and the `sources` table holds a row whose `name` is the settings file's `source` and
whose `url` is on the same host. Its `dailyLimit` caps the run.

**A run never writes a watch.** It creates an `import-runs` row and closes it with a status. There are seven:

| Status | Meaning |
|---|---|
| `running` | the run is collecting |
| `applied` | nothing to change (closed at once), or an approved difference was written |
| `pending_approval` | there is a difference; a person reads it and sets the row to `approved` |
| `approved` | set by a person only; the importer never sets it |
| `rejected` | set by a person only, who said no to the difference; nothing of the run is written |
| `blocked` | the site showed a bot or human check: the brand needs owner-supplied data |
| `failed` | the run or the write did not finish, for any reason, or no usable watch was found |

`--apply-run` writes only a row whose status is `approved`, only when the run's `records.jsonl` is unchanged, and only when
the difference computed now equals the stored one; otherwise the row goes back to `pending_approval` with the new
difference.

**Who does what (issue 105):** a person approves and the importer writes. The admin cannot write a run: its `diff` names a new
watch only by its handle, and the data is in `records.jsonl` on the computer that ran the importer. Only the owner or an editor
can set `approved`, only on a run that is `pending_approval`, and only through the import preview, which checks that the
difference on the screen is still the stored one. An approved run's `diff` cannot change while it stays approved.

Only the owner or an editor can set `rejected` (issue 151), and only on a run that is `pending_approval`. The run then stays
rejected; the way on is a new run. The importer never sets it and writes only `approved` runs; the alerts (A-5.7) speak of
`failed`, `blocked` and `running` only, and the monthly check does not read earlier runs.

`startedAt` is read from the clock when a brand's run starts, and `finishedAt` when it ends. When an approved run is
written, `finishedAt` is the end of that write.

**Exit codes:** `0` finished, `1` failed or refused, `2` wrong usage, `3` stopped at a bot or human check.

## 2. `ImportRuns.diff`

```json
{
  "create": ["<watch handle>"],
  "update": [{"handle": "...", "fields": ["caseDiameterMm"], "changes": {"caseDiameterMm": {"from": 38, "to": 39}}}],
  "conflicts": [{"handle": "...", "reason": "...", "fields": ["..."], "existing": "<handle here, when different>"}],
  "unchanged": ["<watch handle>"],
  "missing": ["<handle of a watch imported before and not seen now>"],
  "rows_differ": [{"handle": "...", "collection": "images", "missing": 0, "different": 1}]
}
```

A run is "empty" when `create`, `update`, `conflicts`, `missing` and `rows_differ` are all empty. Nothing is ever deleted.

A run is complete only when every page and every watch on it was read. A rejected record, a next page that cannot be
followed or a link to another host makes it incomplete, and then `missing` is empty. A web run that finds no usable watch
ends as `failed`.

`missing` also leaves out a watch already marked discontinued, and one whose last import was a run of another source: it may
never have been on this one. A watch that came from the Shopify copy is not left out.

## 3. Run folder `data/runs/<run id>/`

`records.jsonl` (shape: shopify-copy.md section 8, without the Shopify keys), `photos.jsonl`
(`{handle, url, credit, source_url, permission, position}`: addresses only, copied by A-5.4), `exceptions.csv` (the kinds
of shopify-copy.md plus `unreadable_page`), `result.json` (`brand, source, run_id, status, finished_at, complete,
records_sha256`; for a blocked run also `needs_owner_data, reason, url, detected_at`).

In `photos.jsonl`, `handle` is the handle the watch has in the database when it was matched to one, otherwise the new
handle. When the two differ, `record` holds the handle the watch has in `records.jsonl`.

A watch is matched by handle, then by brand and reference (case and punctuation ignored). A new watch's handle is
`<brand>-<reference or name>`. Edited-by-hand and typed-in watches are conflicts. When it is not certain which watch a
record is (two watches with its reference, or its handle on another brand's watch), its photos are left out of `photos.jsonl`.

## 4. Market listing collector (A-5.2)

```
python -m zi_importers.market.collect (--site | --queue <file>) [--out data/market]
    [--config configs/market.toml] [--saved <folder>] [--cap <lookups>]
```

No live lookup is made until the owner has confirmed that the listing site's terms allow it (AP-37): without `--saved`
the command refuses unless the settings file says `live_allowed = true`.

**The format is Person B's proposal of issue 80, taken as it is:** `team/contracts/data-model.md`, "Market lookups (B-5.2)".
`--site` asks `POST /api/market/queue` for the day and hands the results to `POST /api/market/results`, with
`PAYLOAD_SYSTEM_API_KEY` and `ZI_SERVER_URL`; `--queue` reads a saved answer of the first route and sends nothing. With
`--saved` and `--site` together the site must be on this computer.

- **What is searched:** the reference; for a brand whose notes go by model (`f-p-journe`) the words after `--` in the
  watch's `modelKey`. A listing gets that `modelKey` only when its text holds the model's name, accents aside.
- **A day's files** in `--out`: `<date>-lookups.jsonl` (one line per watch asked about: `watch`, `status`, `listings`,
  `dropped`, and `reason` when it was not read) and `<date>-delivery-01.json` onward (what is sent). `status` is `ok`, `no_data`,
  `failed` or `blocked`; `dropped` counts what was left out (`placeholder`, `not_usd`, `no_link`, `price_too_high`,
  `too_many`). A price that names any other currency is `not_usd` (`$12,000 CAD`). `<date>` is the queue's day, also in `seenOn`.
- **A failed lookup is not sent.** It is not "no data", and a watch without a line stays due, so it is taken again.
- **Again on the same day:** a watch with an `ok` or `no_data` line is not asked about again but is sent again, which the
  route allows; after a `blocked` line nothing more is asked that day.
- **Size:** a delivery holds at most 40 lines and stays under the route's 1 MB; a bigger day goes in several, the block in
  the last.
- **Exit codes:** `0` done, `1` something failed (named on the error output), `3` stopped by a bot or human check.

The daily quota and the waits are the scheduler's. `importers/tests/sourcing/samples/market/delivery.json` is the agreed
example: the collector's tests must write it and `tests/integration/refresh-timing.int.test.ts` must accept it.

## 5. Settings files and source kinds

Every `configs/<brand>.toml` has `brand`, `source`, `kind`, `start_urls` (a `csv` source has `file` instead),
`spacing_seconds` (at least 5, default 10), `daily_limit` (default 200), `max_pages` (default 100), `max_bytes`, and the
tables `[fields]` (record key = where to read it), `[constants]`, `[links]`, `[photos]`. No setting switches off robots.txt
or a block check. A brand whose site blocks automatic reading, or whose terms do not allow it, takes a `csv` file only; any other
kind is refused, by brand and by web address (`_FILE_ONLY` and `_FILE_ONLY_SITES` in `zi_importers/config.py`). A brand's own prose
(`description`, `subtitle`), claims and selling prices cannot be mapped.

| `kind` | `[fields]` values | `[links]` | The `sources` row's host |
|---|---|---|---|
| `html_pages` | CSS selectors or labels | `product`, `next` (leave out when `start_urls` are product pages) | the brand's |
| `wayback` | CSS selectors or labels | none; `start_urls` are the old pages' own addresses | `web.archive.org` |
| `csv` | column headings (optional) | none | not checked |
| `html_sitemap` | CSS selectors or labels, only for what the page's JSON-LD leaves out | `match` (part of a watch page's path) | the brand's |
| `products_json` | JSON paths (`variants.0.sku`) | `only_path` with `only_value`, to keep one product type | the shop's |
| `json_endpoint` | JSON paths | `items` (required), `url`, `next` | the brand's |

A label (`"label: Water resistance | Water depth"`) reads a fact by the words printed beside it. When one page gives different
values for a label, the field is left out and listed as a `dropped_value` row whose `value` holds what the page says.
The same happens when a text beside the label is not a fact: over 80 characters, or a sentence. Of such a text only the length
is listed, never its words. Any other field keeps two lines of a page as two words.

An answer that arrives packed (gzip) is unpacked by the shared fetcher before the block check, the robots.txt reader and the
importers see it. `max_bytes` counts for the packed and the unpacked size. An answer in several packed parts is read to its
end, and one with something else after a part is an error.

A `wayback` run asks the archive for a page only when the robots.txt of the brand's own site allows that page. No answer from
that site counts as no. **The Internet Archive is not used** (the owner's decision, 29 Dec 2026; its terms allow scholarship and
research only). The code of this kind stays, and no settings file may name it: `test_guide_examples.py` checks `configs/`.

Numbers are stored in the unit of their key. 1 bar or 1 ATM is 10 m, and 1 day is 24 h. An unknown unit is refused and
listed, and so is a value that gives two different measures (`41 x 47.2 mm`). In a millimetre field, a point or comma is
always the decimal mark. Examples: `10 bar` is 100, `8 days` is 192, `11.925 mm` is 11.925 and `40,5 mm` is 40.5.

`products_json` refuses any price: a shop's price is an offer, not evidence. A `csv` or `wayback` run never reports anything
`missing`.

**Photo permission.** In `photos.jsonl`, archive photos of a watch marked discontinued are `public_credited` and every other
photo is `not_cleared`; that decides what may be copied to Shopify Files (section 7). In the database every photo the importer
adds is `not_cleared` until the owner clears it (issue 120).

## 6. Monthly change check (A-5.10)

`python -m zi_importers.monthly [--configs configs] [--saved <folder per brand>]` runs every brand's settings file as an
ordinary import run (so changes wait for approval in the preview) and writes `data/monthly/<YYYY-MM>.json`:
`{month, checked_at, needs_owner_data, brands: [{brand, status, run_id, new, discontinued, changed: [{handle, specs}],
conflicts, message}]}`. `discontinued` is the run's `missing`: a watch no longer on the site, which a person confirms.
A brand that fails for any reason gets a `failed` entry (`run_id` is null when its run could not be started or closed), and
the others still run.
Made-up brands (example.com hosts) are skipped on a live run. Exit `0`, `1` a brand failed, `3` a brand was blocked.

## 7. Photo copying (A-5.4)

1. `python -m zi_importers.sources.photo_copy --run data/runs/<id>` writes `data/photos/<brand>.jsonl`, one line per photo:
   `{handle, url, alt, credit, pageUrl, permission, position}`. Lines already there are kept, so a person changes a
   `permission` in this file. A picture that two watches share has a line for each.
2. `pnpm tsx src/server/photos/copy-photos.ts --brand <handle> [--apply] [--live]` copies only `public_credited` and
   `cleared` photos into Shopify Files (A-2.6 writer guard) and appends to `data/photos/<brand>.copied.jsonl`:
   `{handle, url (cdn), alt, credit, sourceUrl (the picture's original address), pageUrl, permission, position, fileId, shop}`.
   Before each copy it adds `{shop, sourceUrl, handle}` to `data/photos/<brand>.started.jsonl`, and the same line with
   `nothingMade: true` when Shopify plainly refused. A photo with a start and no copy may already be in Shopify Files: it is
   never copied again until a person has looked and taken its line out. The command says so each time and exits `1`.
   A picture that was already copied to this store is not uploaded again for another watch: that watch gets its own line with
   the same `url` and `fileId`. A picture that Shopify cannot take is listed and skipped; three failures in a row of any
   other kind (the token, the connection, the store, a picture that is not ready in time) stop the command.
3. `python -m zi_importers.sources.photo_copy --record data/photos/<brand>.copied.jsonl --shop <name>.myshopify.com [--apply]`
   adds one `images` row per copy to its watch, skipping rows already there and every copy made in another store. The copies
   must lie in one store's folder on cdn.shopify.com, and the database must already hold a photo from that folder; if it
   holds none, the command stops and names the database, and `--first-from-this-store` says it is the right one. Each new row
   is `not_cleared` until the owner clears it in the admin, whatever `permission` the line has.

## Spot check of the loaded rows (A-1.15)

```
python -m zi_importers.migrate.spot_check --records data/normalised/<date>/records.jsonl --extract <folder> [--live]
```

**Shape of the extract (built by Person B, B-1.12: `scripts/extract-loaded-rows.ts`).** One JSON object per line, field
names of the data model: `watches.jsonl`, `brands.jsonl` (`handle`, `sourceHandle`, `status`), `images.jsonl` and
`market-notes.jsonl`. A watch names its `brand` by handle and its `watchCollection` by name; an image or a note names its
`watch` by handle.
