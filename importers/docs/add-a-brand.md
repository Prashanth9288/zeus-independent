# Add a brand in under an hour

You need: this repository, `uv` with Python 3.14, the admin running on your computer with the brand already in it, and a
key for the importer's system user. The first `uv run` may download Python and the test tools into `importers/.venv`.
Only a site that may not be read needs a change to the code (two lines, next section).

Type every command in the repository's top folder. The paths inside a command are read from `importers/`, so a folder at
the top of the repository is written `../<folder>`.

## Before you start: may the site be read? (5 minutes)

Open the site in your own browser and read two things. The importer obeys `robots.txt` by itself, but it cannot read terms.

1. `https://<site>/robots.txt`: does it refuse everyone, or the watch pages?
2. The terms of use (often "Legal" at the foot of the page): do they forbid automatic reading (robots, scraping), allow the
   content for private use only, or ask for permission before a commercial use? Do they ask for permission before a link?

If either says no to the reading or the use, do not write a settings file for the site. Ask the brand for a list instead
([supplied-files.md](supplied-files.md)). Write down the date, the address of the terms and what they say. Then add the brand to
`_FILE_ONLY` and its address to `_FILE_ONLY_SITES` in `zi_importers/config.py`, so that nobody reads the site by mistake. The brands
already found to say no are there. If only links need permission, ask the owner first.

## 1. Choose the kind of source (5 minutes)

Look at the brand's site in your browser. Take the first line that is true.

| What you find | `kind` |
|---|---|
| the owner or the brand sends a spreadsheet | `csv` |
| the model is discontinued and its page is gone | none: ask the brand for a spreadsheet (`csv`), or list the model as a gap |
| `https://<site>/products.json` answers with a list (a Shopify shop) | `products_json` |
| the site's own scripts load a JSON list of watches | `json_endpoint` |
| `sitemap.xml` lists the watch pages and they hold JSON-LD `Product` data | `html_sitemap` |
| list pages that link to product pages | `html_pages` |

A page that shows nothing without JavaScript cannot be read by `html_pages` or `html_sitemap`. Ask the owner for a file.

For a spreadsheet from the owner or a brand, see [supplied-files.md](supplied-files.md). Before running a wave, check
every settings file: `uv run --directory importers python -m zi_importers.wave_check`.

## 2. Write the settings file (15 minutes)

Make `importers/configs/<brand handle>.toml` from the example of your kind. `brand` is the brand's handle in the admin.
`source` must be exactly the name of a row in the **Sources** table: add that row in the admin first (name, the site's
address, and a daily limit, which counts requests a day, for example 200). An importer only reads a site that has a row.

### html_pages

```toml
brand = "sample-atelier"
source = "Sample Atelier site"
kind = "html_pages"
start_urls = ["https://www.sample-atelier.example.com/watches"]

[links]
product = "a.product@href"
next = "a.next@href"

[fields]
title = "h1.name"
reference = ".ref"
case_diameter_mm = "dd.size"

[photos]
selector = "img.gallery@src"
credit = "Sample Atelier"
```

### html_sitemap

```toml
brand = "sample-atelier"
source = "Sample Atelier site"
kind = "html_sitemap"
start_urls = ["https://www.sample-atelier.example.com/sitemap.xml"]

[links]
match = "/watches/"

[fields]
case_diameter_mm = ".size"
water_resistance_m = "label: Water resistance"   # a fact marked with words only: see Labels below
```

### products_json

```toml
brand = "sample-atelier"
source = "Sample Atelier shop"
kind = "products_json"
start_urls = ["https://shop.sample-atelier.example.com"]

[links]
only_path = "product_type"
only_value = "Watch"

[fields]
title = "title"
reference = "variants.0.sku"

[photos]
selector = "images.src"
credit = "Sample Atelier"
```

### json_endpoint

```toml
brand = "sample-atelier"
source = "Sample Atelier site"
kind = "json_endpoint"
start_urls = ["https://www.sample-atelier.example.com/api/watches"]

[links]
items = "data.watches"
url = "path"
next = "data.next"

[fields]
title = "name"
reference = "ref"
```

### wayback

**Not used** (the owner's decision, 29 Dec 2026). No settings file may name this kind; the example only shows how it was built.

Its source row is the Internet Archive (`https://web.archive.org`). `start_urls` are the old pages' own addresses.

```toml
brand = "sample-atelier"
source = "Internet Archive"
kind = "wayback"
start_urls = ["https://www.sample-atelier.example.com/old/one"]

[fields]
title = "h1.name"
reference = ".ref"

[constants]
production_status = "discontinued"
```

### csv

The file sits beside the settings file. A column named like a field (`title`, `reference`, `case_diameter_mm`, ...) is
read as that field; `[fields]` names other headings. A retail price needs its `retail_source_url` column.

```toml
brand = "sample-atelier"
source = "Sample Atelier file"
kind = "csv"
file = "sample-atelier.csv"

[constants]
retail_currency = "CHF"
```

### Field names

`[fields]` may fill these, and no others: `title`, `reference`, `collection`, `case_material`, `case_diameter_mm`,
`case_diameter_text`, `case_text`, `thickness_mm`, `dial_colour`, `strap`, `movement`, `calibre`, `power_reserve_h`,
`water_resistance_m`, `complications`, `limited_to`, `year_introduced`, `year_discontinued`, `year_text`,
`edition_type`, `production_status`, `audience`, `retail_price_original`, `retail_price_as_of_text`.

A measure is changed to the unit of its field: `10 bar` is stored as 100 (metres), `8 days` as 192 (hours) and `40,5 mm` as
40.5. A value in any other unit is left out and listed in `exceptions.csv`.

`[constants]` may set the same value on every watch: `retail_currency`, `collection`, `case_material`, `strap`,
`movement`, `audience`, `production_status`, `edition_type`. A brand's own words (description, story and the like) are
never copied.

### Selectors

Descendants separated by spaces. Each part is a tag, or any of `.class`, `#id`, `[attr]`, `[attr="value"]`, or a tag with
them (`h1`, `.ref`, `a.product`). A trailing `@name` reads that attribute instead of the text. Nothing else (`>`,
`:nth-child`) is supported.

### Labels

Many sites mark their facts with words only. In `[fields]` of an `html_pages` or `html_sitemap` source, name the label
as the page prints it, with `|` between spellings: `case_diameter_mm = "label: Diameter | Case size"`.

It reads a line `Water resistance: 50 m`, and an element that holds just the label with the value in the element after it
(a table row, for example). Capitals, hyphens and a colon at the end do not matter.

When a page gives **different** values for one label, usually because it describes several versions of a watch, the field is
left out and listed in `exceptions.csv` (`the page gives different values for this`). Nothing is guessed.

A sitemap often lists pages that are no watches, such as a whole collection. Give `title` a selector that only a watch page
has (`body.watch-page h1`): the others are then listed as `unreadable_page` and make no record.

## 3. Try it on saved pages (20 minutes)

Do not tune a settings file against the live site. Save a few pages from your browser into one folder and write a
`pages.json` beside them that maps each address to its file:

```json
{
  "https://www.sample-atelier.example.com/robots.txt": "robots.txt",
  "https://www.sample-atelier.example.com/watches": "list.html",
  "https://www.sample-atelier.example.com/watches/one": "one.html"
}
```

An address that is not listed answers "not found". The run needs the admin on your computer and the importer's key
(`PAYLOAD_SYSTEM_API_KEY`, and `ZI_SERVER_URL` if the admin is not on `http://localhost:3000`). Put both in your own
`.env` file and keep `--env-file ../.env` in the command, which is what reads it; never write them anywhere else.

```powershell
uv run --directory importers --env-file ../.env python -m zi_importers.runner --config configs/sample-atelier.toml --saved tests/sourcing/samples/site
```

`sample-atelier` is a made-up brand with saved pages in the repository: run it once to see what a good run looks like.
Before that, add to your local admin a brand with the handle `sample-atelier`, and a Sources row named
`Sample Atelier site` with the address `https://www.sample-atelier.example.com`.

The run prints its number and what it would change, for example `run 1: pending_approval (3 create, ...)`. It makes a
real import run, so leave it unapproved unless you want those watches in your local admin. A run made from saved pages is
written only to an admin on this computer.

## 4. Read what the run would change (10 minutes)

In the admin open **Import runs**, then your run. In the run's folder `importers/data/runs/<number>/`:

| File | Look for |
|---|---|
| `records.jsonl` | one line per watch; titles and references are right; no sales text, no selling price |
| `exceptions.csv` | every value that was dropped and every page that could not be read, with the reason |
| `photos.jsonl` | photo addresses, each with its credit and source |

If something is wrong, change the settings and run again. Nothing has been written to a watch.

## 5. Run it on the site, approve, apply

Run your command without `--saved`. It asks the site slowly (10 seconds apart at least) and stops at the daily limit.

```powershell
uv run --directory importers --env-file ../.env python -m zi_importers.runner --config configs/<brand handle>.toml
```

Then set the run's status to **approved** in the admin, and apply it, with the number the run printed in place of `123`:

```powershell
uv run --directory importers --env-file ../.env python -m zi_importers.runner --apply-run 123
```

New watches arrive as drafts: the **Watches** list shows them with the status `draft`. The owner turns them on.

## 6. Photos (only with the owner's yes for this brand, AP-41)

```powershell
uv run --directory importers python -m zi_importers.sources.photo_copy --run data/runs/123
```

This only writes the list. Uploading is a separate command with its own approval.

## When something goes wrong

| You see | Meaning |
|---|---|
| `... is not a listed source for this site` | the Sources row is missing, named differently or on another host |
| `the brand ... is not loaded` | the brand's handle is wrong, or the brand is not in your database |
| `load a file it sends` | the brand's site may not be read: read [when-a-site-blocks.md](when-a-site-blocks.md) |
| `blocked` (exit code 3) | read [when-a-site-blocks.md](when-a-site-blocks.md) |
| `failed` with a daily limit message | run again tomorrow |
| `PAYLOAD_SYSTEM_API_KEY is not set` | the command has no `--env-file ../.env`, or the file has no key |
| `saved pages are for a trial` | `ZI_SERVER_URL` points at an admin on another computer |
| `failed` with `no usable watch was found` | the selectors do not match, the site has changed, or the page is built by JavaScript |
| `not an https page of this brand's own site` in `exceptions.csv` | a link leads to another site and was not read, so the run calls nothing missing |
