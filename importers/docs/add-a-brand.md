# Add a brand in under an hour

You need: this repository, the admin running on your computer with the brand already in it, and a key for the importer's
system user. Nothing here needs any change to the code.

## 1. Choose the kind of source (5 minutes)

Look at the brand's site in your browser. Take the first line that is true.

| What you find | `kind` |
|---|---|
| the owner or the brand sends a spreadsheet | `csv` |
| the model is discontinued and its page is gone | `wayback` |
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
address, a daily limit). An importer only reads a site that has a row.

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

### Selectors

Descendants separated by spaces; each is a tag with any of `.class`, `#id`, `[attr]`, `[attr="value"]`. A trailing
`@name` reads that attribute instead of the text. Nothing else (`>`, `:nth-child`) is supported.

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
(`PAYLOAD_SYSTEM_API_KEY`, and `ZI_SERVER_URL` if the admin is not on `http://localhost:3000`). Both come from your own
`.env` file; never write them anywhere else.

```powershell
uv run --directory importers python -m zi_importers.runner --config configs/sample-atelier.toml --saved tests/sourcing/samples/site
```

(`sample-atelier` is a made-up brand with saved pages in the repository: run it once to see what a good run looks like.)

## 4. Read what the run would change (10 minutes)

In the admin open **Import runs**, then your run. In the run's folder `importers/data/runs/<number>/`:

| File | Look for |
|---|---|
| `records.jsonl` | one line per watch; titles and references are right; no sales text, no selling price |
| `exceptions.csv` | every value that was dropped and every page that could not be read, with the reason |
| `photos.jsonl` | photo addresses, each with its credit and source |

If something is wrong, change the settings and run again. Nothing has been written to a watch.

## 5. Run it on the site, approve, apply

Run the same command without `--saved`. It asks the site slowly (10 seconds apart at least) and stops at the daily limit.
Then set the run's status to **approved** in the admin, and:

```powershell
uv run --directory importers python -m zi_importers.runner --apply-run 123
```

New watches arrive as drafts. The owner turns them on.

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
| `blocked` (exit code 3) | read [when-a-site-blocks.md](when-a-site-blocks.md) |
| `failed` with a daily limit message | run again tomorrow |
| no watches found | the selectors do not match, or the page is built by JavaScript |
