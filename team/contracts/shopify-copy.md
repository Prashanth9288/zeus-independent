# Shopify copy contract (C2: the shapes of the Shopify-copy files and the loader function names)

Only writer: Person A. Person B reads it (B-1.12 loads `brands.jsonl` and `records.jsonl`, B-1.13 builds the reconcile
table from the export's counts) and asks for a change through an issue `[for A] ...`. A change goes through a pull
request by Person A that Person B reviews, and is announced in the daily sync. Any change to a key name needs the
owner's yes.

First version: A-1.6 (offline part), 2026-12-15. Sections 2, 5, 7, 8 and 9 changed as the owner agreed on 26 December 2026
(issue 96).

## 1. What the guide fixes (contract C2)

| File | Made by | Read by | Key style |
|---|---|---|---|
| `records.jsonl` | `zi_importers/migrate/normalize.py` (A-1.6, A-1.11) | B-1.12 (real load), B-1.13 (reconcile table) | names in `snake_case` |
| `brands.jsonl` | `zi_importers/migrate/normalize.py` (A-1.6, A-1.11) | B-1.12 | names in `camelCase` |
| `exceptions.csv` | `zi_importers/migrate/claims.py` (`write_exceptions`) | the owner, A-1.11's evidence | columns below |

One JSON object per line in both `.jsonl` files, UTF-8, no byte-order mark. No line of either file has a `status`, a
badge, a percentage or an under-retail field (A-1.6 and A-1.11: "no status, badge or percentage claim in any output").
A brand is created as a draft with no badge whatever the input says (A-1.12).

## 2. `exceptions.csv` (built and tested)

Columns, in this order: `kind, brand, handle, field, value, reason, wording, watch_count`

Written by `write_exceptions(path, rows)` in `importers/zi_importers/migrate/claims.py`, pinned by
`importers/tests/test_claims.py`.

| Column | Holds | Empty when |
|---|---|---|
| `kind` | what sort of exception this is; the kinds are listed in section 8 | never |
| `brand` | the brand's name | the exception is not about one brand |
| `handle` | the Shopify handle of the brand or watch | the exception has no handle |
| `field` | the old record's field the text was found in | not about one field |
| `value` | the value as found | there is none |
| `reason` | why the owner is being asked to look | never |
| `wording` | the words as found in the old record (supplier text is copied only into this file, never into a record) | there are none |
| `watch_count` | how many watches the exception affects, a whole number from 0 up | it does not apply |

File format (Person A's choice, not given in the guide; Person B may ask for another through an issue): UTF-8 without a
byte-order mark, `,` between cells, `\n` at the end of each line, a cell is quoted only when it needs to be, the header
line comes first, and a value is **written exactly as given** (never rewritten). Because of the last point, a cell that
begins with `=`, `+`, `-` or `@` is stored as is and a spreadsheet may read it as a formula: open the file through the
import dialog with every column set to text.

## 3. The hold text (contract C5, built and tested)

`HOLD_TEXT` in `importers/zi_importers/migrate/claims.py` is exactly:

`description quotes a price not yet checked`

It is the same words as in `tests/unit/rules/content.test.ts` and, when `team/contracts/data-model.md` (written by B-1.3)
exists, in its C5 section: `importers/tests/test_claims.py` fails if the Python words and that file differ.

## 4. Not yet proven

The real export (A-1.9, A-1.11) has not been run yet. The names in section 8 were read by Person B from a copy of the store's
data saved on 7 December 2026 and are tested here on made-up data. A name nobody has listed shows up as an `unknown_field`
row in `exceptions.csv`.

## 5. The export folder (`data/export/<date>/`, written by A-1.4, run for real in A-1.9)

Read by B-1.13 for the counts. `manifest.json` is the one file to read; the rest is what A-1.6 normalises.

```
data/export/<date>/
  manifest.json
  images.json
  metaobjects/<type>.jsonl      one file per ZI metaobject type (types that start with zi_)
  theme/snippets/zi-data-*.liquid
  theme/<bases file>            the theme file with each brand's link bases (default sections/zi-brand.liquid)
```

`manifest.json` keys: `export_date`, `api_version` (the version Shopify said it served), `theme` (`id`, `name`, `role`),
`theme_data_files`, `brand_bases_file`, `metaobject_types` (type name to record count), `brand_facts` (`file` and
`count`: the `zi_fact` metaobjects), `images`, `expected_types_missing` (which of `zi_brand`, `zi_watch`, `zi_fact`,
`zi_price_point` were not found) and `skipped_types` (`zi_` types whose name is not plain lowercase).

`brand_bases_file` must be one plain file of the theme, such as `sections/zi-brand.liquid`. The normaliser refuses an export
whose manifest names anything else (another folder, a whole path, another computer).

Each line of `metaobjects/<type>.jsonl` holds `id`, `handle`, `type`, `updatedAt`, `fields` and
`capabilities.publishable.status`, the store's own word for published (`ACTIVE`) or not (`DRAFT`).

Two assumptions to check against the real store at A-1.9 (the guide does not name them): the bases file is
`sections/zi-brand.liquid`, and "the brand fact records" are the `zi_fact` metaobjects. Both can be changed without
changing any other file (`--bases-file`, and the type name in `export.py`).

## 6. Loader functions: the Payload client (A-1.10, built and tested)

`importers/zi_importers/common/payload_client.py`. Person B's real load (B-1.12) and the Phase 5 importers (A-5.1 onward)
import it. The names below are fixed; a change needs the owner's yes.

```python
class PayloadClient:
    def __init__(self, base_url: str, api_key: str, *, user_collection: str = "users", transport=None, sleep=time.sleep,
                 max_attempts: int = 4, page_size: int = 100, max_pages: int = 1000, timeout: float = 30.0) -> None
    @classmethod
    def from_env(cls, env=None, **options) -> "PayloadClient"      # PAYLOAD_SYSTEM_API_KEY, ZI_SERVER_URL
    def find(self, collection: str, where: Mapping | None = None, *, sort: str | None = None, depth: int = 0) -> list[dict]
    def create(self, collection: str, data: Mapping) -> dict
    def update(self, collection: str, doc_id: int | str, data: Mapping) -> dict
```

Errors: `PayloadError` (has `.status` and `.errors`), `PayloadAuthError` (a refused key; not retried) and
`MissingCredentials` (a variable is not set; names the variable, never a value). All three come from the same module.

- **`find` returns every match.** Payload answers a list request with 10 documents unless asked for more; `find` asks for
  pages of 100 and follows `hasNextPage`. If what it collected does not add up to the `totalDocs` Payload reported, or the
  listing never ends, it raises an error and never returns a short list. `where` is Payload's own shape
  (`{"sourceHandle": {"equals": "x"}}`, `{"and": [...]}`, `{"or": [...]}`, `in` with a list); field names and values are
  checked and escaped, so a value such as `a&b=c` cannot change the query.
- **The system user signs in by API key**: `Authorization: <user collection> API-Key <key>`. The key is never printed, is
  removed from anything a server says, and is never sent over plain `http` to another computer (the address must be `https`,
  or `localhost`, `127.0.0.1` or `[::1]`). `ZI_SERVER_URL` is the address (the local admin, `http://localhost:3000`, when
  it is empty). Redirects are never followed.
- **Retries** (after 429, 502, 503, 504 or a dropped connection; waits 0.5, 1, 2 seconds, or `Retry-After`, at most 60): for
  `find` and `update` only. `create` is repeated after 429 only, because after any other failure the record may already be
  saved and a second try could make a duplicate; the error then says it cannot tell, and the next run of the loader looks the
  record up by `sourceHandle` before it creates anything.
- **Nothing is deleted:** the class has no delete.
- The test double is `importers/tests/fake_payload.py` (`FakePayload`, used as the `transport`): it answers 10 documents per
  page like Payload does, reads `where` with its own parser, and can script a busy answer or a dropped connection.

## 7. Brand loader (A-1.12, built and tested)

`src/server/migration/load-brands.ts`, run by `pnpm tsx scripts/load-brands.ts --file <brands.jsonl> [--apply]`:

- `parseBrandsFile(text)` gives `{ brands, rejected, droppedFacts }`.
- `loadBrands(payload, brands, { user, apply })` gives `{ applied, create, fill, skip, forOwner, failed, facts }`.
  Without `apply` it writes nothing.
- `findImporterAccount(payload)` gives the one `system` user, whose email the audit log records.

**Keys read from each line of `brands.jsonl`** (a change needs the owner's yes):

| Key | Required | Value |
|---|---|---|
| `handle` | yes | lower case letters, digits, `-`, `_` |
| `name` | yes | text |
| `sourceHandle` | no | the Shopify handle; `handle` is used when absent |
| `shopifyVisibility` | no | `live`, `hidden` or `unknown` |
| `shopifySource` | no | `metaobject` or `theme_file` |
| `country`, `origin`, `founded`, `founders`, `ownership`, `story`, `whyCollectible`, `productionNote`, `website`, `instagramHandle`, `inStoreCollectionId`, `dataSourceNote`, `seoTitle`, `seoDescription` | no | text |
| `tier` | no | text, as the store has it; sent only with a new brand, never for a brand that already exists |
| `facts` | no | list of `{ statement, sourceUrl }`; a fact with no web link is left out and listed |

Every other key is ignored, and `null` or empty text counts as absent.

- A blocked brand is skipped. A brand is found by `sourceHandle`, then by `handle`.
- An existing brand only has an empty `sourceHandle`, `shopifyVisibility` or `shopifySource` filled. A new brand and its
  facts are saved together or not at all.
- Every write runs with the access rules on (`importerFills`, data-model.md). A brand goes to `forOwner`, with nothing
  written, when it has been active, or when its Shopify handle would be set and differs from its `handle`. After a fill
  the brand is read back: only fields that really changed are listed in `fill`, the others in `forOwner`.

## 8. File shapes (A-1.6, A-1.9; built)

`python -m zi_importers.migrate.normalize --export data/export/<date> --out data/normalised/<date>` writes the three
files. Functions: `normalise_export(folder)`, `normalize_brand(node, facts=...)`, `normalize_metaobject(node, brands=...)`,
`normalize_snippet(text, brand)`; in `claims.py`, `quotes_a_price`, `page_claims`, `claim_rows`, `write_exceptions`.
`--pages <folder>` gives it the saved brand pages (one `.html` file per brand, the handle in its name): the badges, the
percentages and most link starts are only there.

`brands.jsonl` holds the keys of section 7.

### The store's own names

**Theme files** (`snippets/zi-data-<brand>.liquid`) use short keys:

| Key | Record key | Key | Record key |
|---|---|---|---|
| `h` | `handle` | `cs` | `description` |
| `t` | `title` | `of` | `source_url` (only its end) |
| `r` | `reference` | `iu` | the photo's `url` (only its end) |
| `c` | `collection` | `wd` | the photo's `fill_frame` |
| `e` | `edition_type` | `lo`, `hi` | `estimate`: `low_usd`, `high_usd` |
| `ps` | `production_status` | `ed` | `estimate`: `date` |
| `au` | `audience` | `eb` | `estimate`: `basis` |
| `m` | `case_material` | `es` | `estimate`: `sources` |
| `dc` | `dial_colour` | `dp` | `estimate`: `data_points` |
| `st` | `strap` | `mp` | `estimate`: `position` |
| `mv` | `movement` | `rp` | `retail_price_usd` |
| `cx` | `complications` | `ra` | `retail_price_as_of_text` |
| `n` | `limited_to` | | |

`d` is `case_diameter_mm` when it is one number, otherwise `case_diameter_text` (such as `41 x 47.2`). `y` is
`year_introduced` when it is one year, otherwise `year_text`. A theme file has no source link for a retail price, so that
price is left out and listed.

**Watch metaobjects** differ from the record keys in these fields:

| Store field | Record key |
|---|---|
| `official_url` | `source_url` |
| `summary` | first line: `collection`; second line, if there is one: `subtitle` |
| `case` | `description` (not `case_text`) |
| `year` | `year_introduced`, or `year_text` for a range such as `2001 to 2005` |
| `retail_price_as_of` | `retail_price_as_of_text` |
| `images` | a list of MediaImage ids: each one is looked up in `images.json` |
| `image_credit`, `image_permission`, `image_source_url` | `credit`, `permission` and `source_url` of that watch's photos |

`estimate_sources` can hold several links, one per line. An `alt` that is only the watch's handle is not copied.

**Brand metaobjects:** `summary` is `story`, and `production` is `productionNote`. `facts` is a list of `zi_fact` ids and
links the facts to their brand (a fact may also name its brand); an id that is not in the export is a `dropped_value` row
with field `facts_list`. `link_verified`, `content_status` and the brand's `last_checked` are not copied and have no row.

**Choice values** the store writes, besides the names of the tables' own choices:

| Field | Store value | Stored as |
|---|---|---|
| edition | `Current collection`, `Limited edition`, `Unique piece` | `regular`, `limited`, `unique` |
| production | `In production 2026` (any year) | `in_production` |
| estimate basis | `Dealer asking prices`, `Dealer and market listings` | `dealer_listings` |
| estimate basis | `Mixed sources` | `mixed` |

**Published or not:** `ACTIVE` is `live`, `DRAFT` is `hidden`, anything else is `unknown`. A theme-file watch takes its
brand's value. It only sets `shopify_visibility` (`shopifyVisibility` for a brand).

A field whose place is already taken by another keeps its own name and is listed as `unknown_field`.

`records.jsonl`, one watch a line. A key with no value is left out; the first eight and the four lists are always there.

| Key | Value |
|---|---|
| `handle`, `source_handle`, `brand` | handles; `brand` is the brand's Shopify handle |
| `title` | the name, or the reference when there is no name |
| `shopify_source`, `shopify_visibility` | `metaobject` or `theme_file`; `live`, `hidden` or `unknown` |
| `subtitle`, `reference`, `collection`, `case_material`, `case_diameter_text`, `case_text`, `dial_colour`, `strap`, `movement`, `calibre`, `complications`, `year_text`, `description` | text |
| `case_diameter_mm`, `thickness_mm`, `power_reserve_h`, `water_resistance_m`, `limited_to`, `year_introduced`, `year_discontinued` | numbers |
| `edition_type`, `production_status`, `audience` | the choices of the watches table |
| `source_url` | web link |
| `last_checked` | day, `YYYY-MM-DD` |
| `retail_price_usd`, `retail_price_original`, `retail_currency`, `retail_price_as_of_text`, `retail_source_url` | only with a web link to the source |
| `hold_reasons` | list; holds the text of section 3 when the description quotes a price |
| `estimate` | `{low_usd, high_usd, date, basis, sources, data_points, position, scope}`, only with a date and a source |
| `value_history` | list of `{year, usd, source}` |
| `images` | list of `{url, permission, alt, credit, source_url, fill_frame}`; `not_cleared` unless the store says otherwise |
| `price_points` | list of `{kind, amount_usd, date, source_url}` |

`exceptions.csv` `kind` values: `claim`, `dropped_value`, `unknown_field`, `rejected_watch`,
`rejected_brand`, `excluded_brand`, `duplicate`, `owner_field`, `unreadable_file`, `hidden_photo` (one row for each brand and
missing thing: how many of its watches have a photo that no page may show, for want of a permission, a credit or a source link).

**The four claims the reconcile step counts.** All have `kind` = `claim`:

| `field` | One row for | `value` | `wording` | `watch_count` |
|---|---|---|---|---|
| `under_retail_badge` | each saved brand page with `data-ur` set | empty | `Under retail` | watches that showed it |
| `percent_below_retail` | each saved brand page with a number in `data-urp` | the number | such as `30% below MRP` | watches that showed it |
| `retail_position_label` | each watch with a value in `mp` or `market_position` | the label | the label | 1 |
| `price_in_text` | each description that quotes a price | empty | the words found | 1 |

`data-ur` and `data-urp` are on the element with the id `zx-brand`. "Watches that showed it" are all of the brand's copied
watches except discontinued and unique ones. A price in any other text leaves that text out, with a `dropped_value` row
under its own field. Any other claim keeps the field it was found in.

The tier is copied, and still has an `owner_field` row: the reconcile step reads the exported tier there.

No line of either `.jsonl` file has a status, badge or percentage field. A text that makes such a claim is left out and
listed. `in_store_collection` is dropped and listed for Patek Philippe and Audemars Piguet.

Short links (A-1.11, `migrate/brand_bases.py`). A theme file may hold only the end of a photo or page address. The start of
the page links, the start of the photo links and the brand's photo credit are in `data-src`, `data-img` and `data-credit`
on the script element that holds the watch list, in the theme file itself or on the brand's saved page. A brand without
them is looked up in the bases file of section 5, and with `--pages` each such address is checked against the brand's saved
page. A photo's own credit is kept, and a credit is never made up. A `dropped_value` row with field `link_base` lists a
brand with no address or more than one, or whose address from the bases file makes no link found on its saved page (not
used; photo and page addresses are checked separately) or has no saved page (used, unchecked).
`python -m zi_importers.migrate.brand_bases --export <folder> [--pages <folder>]` prints what was found.

Nothing is left out in silence:

- Formatted (rich) text is copied as plain words, each paragraph, heading and list item on its own line. Any other
  object, or true or false, where words belong is a `dropped_value` row.
- A list in a theme file that cannot be read gets an `unreadable_file` row with its line in `value`, and nothing inside
  it is read.
- A fact that no brand in the output uses is a `dropped_value` row.
- A price point may name its watch by metaobject id or by handle.
- The store's `excluded` and `ads_excluded` flags, when on, are `owner_field` rows. What excludes a brand is still
  `src/domain/rules/brand-policy.json`.

## 9. Loader functions (A-1.10, built)

`python -m zi_importers.migrate.load --records <records.jsonl> [--apply]`. A dry run unless `--apply`. Needs
`PAYLOAD_SYSTEM_API_KEY` and `ZI_SERVER_URL`. Exit 1 when a record was rejected, a write failed or the server did not keep
a value. The brands are loaded first (section 7).

In `zi_importers.migrate.load`:

| Function | What it does |
|---|---|
| `content_hash(doc)` | hash of the fields an import may update; the order, `40` against `40.0`, a date with a time and a table default do not change it |
| `update_data(data, doc)` | the fields of `data` that differ; a value the source no longer has is not cleared |
| `build_writes(record, brand=, collection=)` | the watch data and its related rows |
| `load_existing(client)` | brands, watches, watch collections and the related rows |
| `build_plan(records, existing, run_id=, today=)` | what would change; writes nothing |
| `apply(client, plan)` | writes the plan, then reads every written watch back |

`Plan.diff()` returns `{create, update, conflicts, unchanged, missing, rows_differ}`; `update` items are
`{handle, fields}` and `conflicts` items are `{handle, reason, fields}`.

A conflict is left for a person: a watch edited since the last import, a watch typed in by hand, a record that carries a hold
and whose description differs from the stored one, or a handle that belongs to another record. A hold the owner has cleared
never comes back, and it does not stop later changes to other fields. `status` is never sent, so a new watch is a draft.

When the record carries a hold, the description is the same and the stored watch has no hold, the owner cleared it or it is
found only now. The loader cannot tell which, so every run prints the watch as `hold to look at` and changes nothing. These
watches are in `Plan.holds`, not in `Plan.diff()`.

Rows of market notes, value history and price points are only added. Photos are added when a watch is created, or when a
half-loaded watch is finished. On a loaded watch, a new or different photo is listed in `rows_differ` and never written.
`importedAt` is filled in last: a watch with an `importHash` and no `importedAt` is half loaded, and the next run finishes
it, with the new values if its source has changed since. A staff edit on it is still a conflict.

**Photo permission:** `records.jsonl` keeps what the store said, and the table keeps `not_cleared` for every photo the importer
adds, whatever it sends (issue 120): the owner clears photos. So a stored permission that differs is not listed, except when
the store says `removed_on_request` and the stored photo does not.

A collection is found by its name, then by its handle (the brand's handle, a hyphen, the name as a slug). A name with no
letter or digit to make a handle from rejects its watch. A collection the server refuses fails its own watches only. The
read-back covers the hold reasons and the three source fields as well as the content.

## Fresh export for the final refresh (A-3.1)

After the owner's yes (AP-27): run the export and the normaliser as for A-1.9 and A-1.11, into folders of their own date,
then `python -m zi_importers.migrate.compare_exports` (its options are in the module's text). `summary.md` (counts only)
goes into the evidence file; `differences.csv` and `sha256.txt` go to the from-A folder with the files. `export/...` and
`cleaned/...` in `sha256.txt` are the fresh export folder and the three normalised files.
