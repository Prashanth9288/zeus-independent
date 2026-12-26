# Scale test: 500 brands and 50,000 watches (B-6.4)

P6-16, quality requirement "Scale" (guide section 9.2): the design holds at 500 brands and 50,000 watches without a
redesign, and the biggest brand page has 2,000+ watches. Gate check G6.3.

**Result: RESULT_PLACEHOLDER**

## How it was measured

- Test: `tests/integration/scale.int.test.ts`, size `full`, run on DATE_PLACEHOLDER on this computer (Windows,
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

NUMBERS_PLACEHOLDER

## What this test does not cover

- **Page speed in a browser** (mobile Largest Contentful Paint under 2.5 s on 4G, brand page first view under 100 KB
  before images): these are measured on the rendered pages, which are Person A's (hub and brand pages) and Person B's
  watch page (B-2.10). This test measures the data each page is built from; a page cannot be faster than its data.
- **The hosted database.** The numbers are from this computer. The production database (B-3.3) is a paid plan in
  Singapore; its numbers need a staging run (B-2.9) with the owner's yes.
- **Real data.** No real brand or watch was used (none may be loaded without AP-6). The wave importer settings
  (A-6.2, A-6.3) are not finished, so the load used made-up rows, not the importers.
