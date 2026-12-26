# Search and ads at go-live (A-3.7)

**Status: draft.** Nothing here is run before "approve public launch" (O-3.1), AP-30 and AP-31. It is step 8 of
`cutover.md`, and it starts only after the redirects and the menu link are live.

Roles: **O** = the owner, **A** = Person A, **B** = Person B.

## Access, and its limits

| Where | Access A is given (by O) | A never |
|---|---|---|
| Google Search Console property | Full user, used only to submit the sitemap and read reports | changes settings, users or removals |
| Merchant Center | Viewer | edits a feed, a product or a setting |
| Ad accounts | Viewer | edits an audience, a campaign or a budget |

A tells O at once if a ZI address shows up in a feed or an audience. A does not fix it there.

## Turn indexing on

| # | Who | Step | Check |
|---|---|---|---|
| 1 | A | Ask B in one line, after O's yes | Asked, date noted |
| 2 | B | Change the indexing setting on the production host | Changed |
| 3 | O | Promote a new production build (AP-28) | The new build is live |
| 4 | A | Open the hub, one brand and one watch under `/apps/zi/` and read the response headers and the page head | No `noindex` anywhere |
| 5 | A | Open `https://zeuskicks.com/robots.txt` | Nothing disallows `/apps/` |
| 6 | A | Open `https://zeuskicks.com/apps/zi/sitemap.xml` | Lists the hub and every active brand and watch; no draft brand |

## Submit the sitemap

1. In Search Console, open Sitemaps and submit `apps/zi/sitemap.xml`.
2. Note the date, the status and the number of addresses it found.
3. Look again the next day: the status is "Success". If it is not, note the message and tell O.

## Ads and Merchant Center (look only)

| # | Check | Result |
|---|---|---|
| 1 | No feed in Merchant Center holds an address containing `/apps/zi/`, `/pages/zi-brand/`, `/pages/zi-watch/` or `/pages/zeus-independent` | |
| 2 | No website audience in any ad account includes those addresses | |
| 3 | Patek Philippe, Audemars Piguet and Rolex are in no ad and no audience | |
| 4 | The pages stay open to search (checks 4 and 5 above) | |

## One week later

- Search Console, Pages report: note how many ZI addresses are indexed and any "not found" or "blocked" entry.
- Repeat checks 1 and 2 above once.
