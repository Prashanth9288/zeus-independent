# Scale test: 500 brands and 50,000 watches (B-6.4)

P6-16, quality requirement "Scale" (guide section 9.2): the design holds at 500 brands and 50,000 watches without a
redesign, and the biggest brand page has 2,000+ watches. Gate check G6.3.

**Result: met.** Every budget was met at full size (500 brands, 50,000 watches; the largest brand 2,200 watches, 2,090
of them active): `Tests 9 passed | 2 skipped (11)`, 160 s. The two skipped tests are the ones that run only when
`ZI_PG_BIN` is **not** set. One is close: the sitemap list took 4,977 ms (median) against its 5,000 ms budget, and its
slowest read was 5,519 ms (see "What to watch").

## How it was measured

- Test: `tests/integration/scale.int.test.ts`, size `full`, run on 27 December 2026 on this computer (Windows,
  7.8 GB of memory, PostgreSQL 18 on the same computer), holding the heavy lock with nothing else heavy running.
  Command (in the main folder, detached at the branch's head, with the guard's own test database and `ZI_PG_BIN` set;
  the full run fails without it, so the backups are always measured), in PowerShell:
  `$env:ZI_SCALE='full'; $env:ZI_SCALE_REPORT='<file>'; pnpm test:int tests/integration/scale.int.test.ts`.
- Data: made-up rows only, on the disposable test database (the guard in `tests/integration/setup.ts` chooses it and
  was not changed). 500 brands, 5,000 collections, 50,000 watches (1 in 20 a draft), the largest brand with 2,200
  watches (2,090 active), 150,000 photos (one in three not cleared), 50,000 market notes, 100,000 yearly prices and
  20,000 enquiry clicks. The rows go in with plain SQL after Payload builds the tables; every read then goes through the
  app's own code: the page-data functions (`src/server/queries`), Payload's lists as the owner signs in to them, the
  daily market batch (`planToday`, B-5.2) and the backup job (B-3.8).
- Each time is the median of 5 reads after one warm-up read (the daily batch too); the backup and its restore test are
  one run each. Next's page cache is not running in a test, so every
  time is the **uncached** worst case (the first visit after a save purges the cache); in the app the page-data
  functions are cached for 5 minutes.
- The everyday `pnpm test:int` and GitHub run the same file at a small size (20 brands, 4,000 watches, the largest
  brand still 2,200), with the same budgets, so a change that breaks the budgets for the largest brand fails there too.

## The numbers beside the targets

All times in milliseconds, median of 5 (slowest of the 5 in brackets). Full size, 27 December 2026.

| What | Measured | Target | Met |
|---|---|---|---|
| Made-up catalogue loaded | 500 brands, 50,000 watches (47,500 active), 150,000 photos; largest brand 2,200 | 500 brands, 50,000 watches, a brand with 2,000+ | yes |
| Hub page data (every brand with its count) | 257 (435) | 1,000 | yes |
| Hub page data, size | 56,906 bytes | 100 KB (102,400 bytes) | yes |
| Largest brand page, first page | 83 (195) | 1,000 | yes |
| Largest brand page, last page | 31 (32) | 1,000 | yes |
| Largest brand page, search "Model 19" | 25 (27) | 1,000 | yes |
| Largest brand page, one filter | 23 (25) | 1,000 | yes |
| Largest brand page, size of one page (24 watches) | 12,263 bytes | 100 KB (102,400 bytes) | yes |
| Watch page of the largest brand (photos, other versions, note, prices) | 26 (36) | 1,000 | yes |
| Watch page of a small brand | 16 (17) | 1,000 | yes |
| Watch page data, size | 11,891 bytes | none set | n/a |
| Sitemap list (every active brand and watch) | 4,977 (5,519) | 5,000 | yes, closely |
| Sitemap addresses | 48,000 (500 brands + 47,500 watches) = 1 file | 50,000 per file | yes |
| /admin watches, first page of 100 | 143 (168) | 1,000 | yes |
| /admin watches, deep page | 433 (675) | 1,000 | yes |
| /admin watches, search "Model 1234" | 48 (49) | 1,000 | yes |
| /admin watches of the largest brand | 21 (22) | 1,000 | yes |
| /admin watches, count | 3 (3) | 1,000 | yes |
| /admin brands | 8 (10) | 1,000 | yes |
| Daily market batch (`planToday` over every active watch) | 7,247 (9,243); never more than 40 picked | 30,000; 40 a day | yes |
| Memory of the test process after the daily batch | 840 MB | none set | n/a |
| Encrypted backup of the whole catalogue | 1,581 (one run) | backup + restore 600,000 | yes |
| Restore test of that backup (same counts: 500 brands, 50,000 watches, 150,000 photos, 1 user) | 8,475 (one run) | (in the line above) | yes |
| Encrypted copy, size | 4.8 MB | none set | n/a |
| Loading the made-up rows (set-up, not a target) | 59,571 | none | n/a |

Sizes on disk: whole database 104.4 MB; tables (MB): images 37.1, watches 23.1, value_history 15.3, market_notes 7.3,
leads 4.2, watch_collections 1.0, brands 0.2.

The small size (20 brands, 4,000 watches, the largest brand still 2,200) passed the same budgets the same day:
`Tests 9 passed | 2 skipped (11)`, 40 s.

## What to watch

- **The sitemap list is the slowest read and sits at its budget.** `readSitemap` in `src/server/queries/read.ts`
  fetches all 47,500 active watches through Payload in one list; the time grows with the catalogue. It is cached for
  5 minutes and read only by `/sitemap.xml`, so visitors never wait on it, but past about 50,000 watches it will
  pass 5 s. At the same point the sitemap needs more than one file: 48,000 addresses leave room for 2,000 more before
  the 50,000-per-file limit. Both are answered by splitting the sitemap by brand (`generateSitemaps()`, planned in
  Person A's A-3.7; noted in `src/lib/seo/crawl.ts`), after which each read lists one brand's watches.
- **The /admin deep page** (433 ms) grows with the page number, as offset paging does; it stays well inside 1 s at
  50,000 watches.
- **The hub** makes one count per brand (500 counts); 257 ms is inside the budget, and the page is cached.

## What this test does not cover

- **Page speed in a browser** (mobile Largest Contentful Paint under 2.5 s on 4G, brand page first view under 100 KB
  before images): these are measured on the rendered pages, which are Person A's (hub and brand pages) and Person B's
  watch page (B-2.10). This test measures the data each page is built from; a page cannot be faster than its data.
- **The hosted database.** The numbers are from this computer. The production database (B-3.3) is a paid hosted plan;
  its numbers need a staging run (B-2.9) with the owner's yes.
- **Real data.** No real brand or watch was used (none may be loaded without AP-6). The wave importer settings
  (A-6.2, A-6.3) are not finished, so the load used made-up rows, not the importers.
- **After an interrupted run.** If a run is stopped during the backup step, its temporary folder
  `zi-scale-backups-*` in the Windows temporary folder (`%TEMP%`) may still hold an unencrypted copy of the made-up
  catalogue. Delete that folder by hand; a run that finishes always deletes it itself.
