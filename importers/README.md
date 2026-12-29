# Importers

Python 3.14, standard library only. Everything runs from the repository root with `uv`.

```powershell
uv run --directory importers pytest -q
```

## Start here

| You want to | Read |
|---|---|
| add a brand | [docs/add-a-brand.md](docs/add-a-brand.md) |
| know what to do when a site blocks a run | [docs/when-a-site-blocks.md](docs/when-a-site-blocks.md) |
| know the files and formats the parts share | [../team/contracts/importers.md](../team/contracts/importers.md) |

## What is here

| Command | What it does |
|---|---|
| `python -m zi_importers.runner` | one brand, one run: collect, compare, wait for approval, apply |
| `python -m zi_importers.monthly` | every brand's run, with the month's new, discontinued and changed watches |
| `python -m zi_importers.sources.photo_copy` | the list of photos of a run that may be copied to Shopify Files |
| `python -m zi_importers.market.collect` | dealer listings for the day's queue, handed back to the site. No live lookup until AP-37 |
| `python -m zi_importers.migrate.export` | the read-only copy of the old Shopify data |
| `python -m zi_importers.migrate.normalize` | the three normalised files from that copy |
| `python -m zi_importers.migrate.load` | loads them into the database |

## Rules that no setting can change

- `robots.txt` is obeyed, and requests to a site are spaced and counted.
- A bot check, a human check or a refusal stops the run. It is never worked round.
- A brand's own text, claims and selling prices are never copied.
- A run writes no watch until a person has approved it.
- A photo is `not_cleared` until the owner clears it. The importer's account cannot save anything else (issue 120).
