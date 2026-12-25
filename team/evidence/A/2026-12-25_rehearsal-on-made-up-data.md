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
