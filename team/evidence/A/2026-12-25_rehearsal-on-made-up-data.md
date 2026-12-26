# Rehearsal: Person A's whole chain on made-up data

Person A, 25 Dec 2026. Branch `a/6.2-person-a-combined`.

**This closes no package. No real export, store, brand site or market site was used, and no real brand is in it.** It shows that
the output of each step is what the next one reads. It ran on a temporary database and a local server; both were removed.

## The chain and what came out

| Step | Package | Result |
|---|---|---|
| Copy of a made-up store (4 brands, one of them an excluded handle; 3 store watches, 34 in theme files) | A-1.4, A-1.9 | written; 3 theme data files, 4 brand records |
| Link bases and credits, checked against saved pages | A-1.11 | 2 of 3 brands; the third is listed |
| Normalise | A-1.6, A-1.11 | 3 brands, 36 watches, 1 held for a quoted price; the excluded brand left out |
| Second copy with one change, compared | A-3.1 | 1 difference found |
| Load brands | A-1.12 | 3 created |
| Load watches: dry run, apply, apply again | A-1.10 | 36 to create; 36 created with 34 photos; then 0 changes |
| Load the second copy | A-1.10 | 1 update |
| Activate | A-1.13 | the watch with a quoted price, and those of the brand hidden in the store, stay drafts |
| Hub, brand and watch pages, not signed in | A-2.3, A-2.4 | made-up brands, watches, photos and credits shown; the quoted price is nowhere |
| Brand importer: run, approve, apply | A-5.1 | 1 created, 2 updated after the approval |
| Settings check | A-6.2 to A-6.5 | no problem |
| Market lookup: queue, collect, hand over, twice | A-5.2 | 1 note written; the second delivery changes nothing |

Every kind of brand source (HTML, sitemap, products.json, JSON, CSV, Wayback) already has the same
run, approve, apply, "nothing left to do" test in importers/tests/test_importer_integration.py.

## Faults it found, each fixed with a test written first

1. A photo address was also used to complete page links, which would have given wrong source links.
2. "Public, credited" with a comma was read as not cleared. Unknown permission words are now listed.
3. A photo with no permission, credit or source link is never shown (R9), and nothing said so. `exceptions.csv` now counts them
   for each brand (`hidden_photo`). **For the owner: if the real theme files hold photo names only, no copied photo will show
   until a permission and a source are given.**

## Seen, and not faults

- /sitemap.xml is empty: indexing is off until the owner turns it on.
- An unknown brand address answers 200 with the not-found page (known, A-2.3 evidence).
- A brand activates even when none of its watches can.
- After the copy from Shopify, a first importer run lists every watch the site does not show as missing. Nothing is removed.

## Every check on this branch, 25 December

```
uv run --directory importers pytest -q       940 passed
pnpm typecheck                               exit 0
pnpm lint                                    0 errors, 20 warnings
pnpm test:unit                               116 files, 2752 passed
pnpm test:int (three temporary databases)    33 files, 470 passed, 2 skipped
pnpm build                                   exit 0
playwright, all end-to-end tests             22 passed, 5 skipped, 1 failed (below)
node scripts/check-secrets.mjs               PASS
node scripts/check-ownership.mjs             PASS (against phase-1/data-foundation)
```

The failed test is Person B's `tests/e2e/page-blocks/compare.spec.ts`, "no price anywhere on the page". No price is shown: it
reads the whole page and meets the words "estimates" and "price" in the legal footer, which A-2.4 put on every page (issue 71).
`main` has the same footer. The end-to-end tests are not part of the automatic checks. The file was not touched.

Text for Person B, not sent yet:

> [for B] compare.spec.ts: "no price anywhere on the page" fails since the legal footer is on every page. The footer says
> "Estimates are a guide ..." and "The final price is given in a written quote ...". Please read `main` instead of `body` for the
> word check (`page.locator('main').innerText()`), and keep the check for 97,531 on the whole page as it is.

## The shared branch merged in, 26 December

Person B merged the watch loader (#78) by squash, so git saw two versions of `importers/zi_importers/migrate/load.py` and
`team/contracts/shopify-copy.md`. The merged version is the same, byte for byte, as `7b16c69`, which this branch already
holds with later changes on top; this branch's version of both files was kept. Run again on the merged result:

```
uv run --directory importers pytest -q       940 passed
pnpm typecheck, pnpm lint                    exit 0; 0 errors, 20 warnings
pnpm test:unit                               118 files, 2776 passed (two files did not start in the full run on a
                                             busy computer and were run on their own: 63 of the 2776)
pnpm test:int (three temporary databases)    34 files, 474 passed, 2 skipped
pnpm build                                   exit 0
```

The end-to-end tests were not run again.

## `a/1.3-local-checks` merged in, 26 December (issue 88)

Two commits of 24 December had been left out of this branch: f0b164a (two evidence files) and 3f50e77 (the cold try of
the importer guide). The rehearsal fixes (eacfece) do not cover them, so the branch was merged. There was no clash; of the
log, only its three new rows were taken. Every other `a/` branch was compared line by line: nothing else is missing (the
guard test marked "do not merge" stays out).

What it adds: a run made from saved pages is refused unless the admin is on this computer; clearer messages; the guide.

```
uv run --directory importers pytest -q       950 passed
pnpm typecheck, pnpm lint                    exit 0; 0 errors, 20 warnings
pnpm test:unit                               118 files, 2776 passed
```

No TypeScript file changed, so the build and the database tests were not run again.
