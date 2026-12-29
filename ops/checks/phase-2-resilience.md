# Phase 2 speed, freshness and resilience checks (B-2.14)

**Status: the checks that can run on this computer are written (`tests/e2e/enquiry/resilience.spec.ts`, made-up data);
the result of the local run is in `team/evidence/B/2026-12-27_phase-2_B-2.14_resilience-spec.md`. The proof on staging is held until B-2.9's staging exists (AP-23, AP-5, AP-20). The gate summary
`team/evidence/B/gate-2.md` is held until every Phase 2 package has its evidence and the owner walks through staging.**

Staging's catalogue comes from B-2.9's own load, never from the real database. Fill in the "Result" column on staging,
with the date, and keep each screenshot or number in `team/evidence/B/` under the name given.

## On this computer (done in code, re-run before the staging proof)

`pnpm test:e2e -- tests/e2e/enquiry/resilience.spec.ts`, with the heavy lock and no dev server on port 3000. It runs on
the guarded test database with made-up records.

| Check | What the test proves | Test |
|---|---|---|
| G2.8 (search) | A brand with 49 references shows 24 cards on its first page, and its search finds the 49th reference, which sits on page 3 | "G2.8: the big brand page ..." |
| G2.9 (edit) | An editor's save shows on the public watch page at once (the save purges the cached page, B-2.3); the test allows the full 5 minutes and logs the seconds | "G2.9: an edit ..." |
| G2.9 (photo) | An editor's take-down (permission "removed on request") removes the photo from the public page at once | "G2.9: a photo take-down ..." |
| P2-39 (rates) | A rate whose source has not answered for days still shows, with its date, and says "This is the last rate we could get." | "P2-39: with the rate source down ..." |
| P2-39 (two editors) | When one editor has a watch open in the admin, Payload locks it: another editor's save is refused and the admin tells them | "P2-39: two editors ..." |

What the local run does **not** prove: speed (the dev server is not the production build and runs on this computer, not
in Singapore), 2,000+ references (the local brand has 49, enough to need three pages), and a cached page with the app
stopped (that needs the hosting's cache). Those are proved on staging below.

## On staging (held: needs B-2.9's staging)

| # | Check | How | Pass when | Evidence file | Result |
|---|---|---|---|---|---|
| 1 | G2.8 speed: the biggest brand page (2,000+ references) | Chrome DevTools Lighthouse, mobile, "Slow 4G", in an incognito window after typing the staging password (PageSpeed Insights cannot get past the password), on the biggest brand's staging address | LCP under 2.5 s; performance and SEO scores at the targets the owner set (AP-17) | `2026-MM-DD_phase-2_B-2.14_g2-8-speed.png` | held |
| 2 | G2.8 search beyond page 1 | On the biggest brand page, type the reference of a watch that is on page 3 or later (sorted by title) in the search box | The watch is found on the first page of results | `..._g2-8-search.png` | held |
| 3 | G2.9 edit | Sign in as an editor, change one watch's title, save; open the public page in another window and reload once a minute | The new title shows within 5 minutes (write down the minutes) | `..._g2-9-edit.png` | held |
| 4 | G2.9 photo take-down | As an editor, press "Take down" on one photo; reload the public page once a minute | The photo is gone within 5 minutes | `..._g2-9-takedown.png` | held |
| 5 | G2.10 cached page with the app stopped | Open a watch page twice (so it is cached). In the staging Vercel project only, the owner pauses the project (Settings → General → Pause Project, then resumes it straight after). Never change `DATABASE_URL` for this check. Open the same page again | The page still shows (from the cache); note how it behaves when the cache has expired | `..._g2-10-cached.png` | held |
| 6 | P2-39 rates with the source down | Only once A-2.8's source is approved (AP-21). The owner blocks the source for a day (or the job is not run); open a page and choose a currency | The last dated rate shows with "This is the last rate we could get." | `..._rates-stale.png` | held |
| 7 | P2-39 two editors | Two editors sign in on two computers and open the same watch | The second sees that the first is editing and cannot save; note that Payload offers "Take over", which lets the second continue only after the first is pushed out | `..._two-editors.png` | held |
| 8 | G2.1 walk-through | Walk the owner through hub, brand and watch pages on staging | The owner approves the look | the owner's written yes | held |
| 9 | G2.12 go-live list | Copy in the results of B-2.4's go-live list and the two-factor enrolment of every human account | Every item done | `..._g2-12-go-live.md` | held |

## Gate summary (held)

`team/evidence/B/gate-2.md` lists the 17 checks of guide section 11.2, each with its result, who ran it and the path of
its evidence file: Person B's files and Person A's (A-2.12, A-2.5, A-2.10, A-2.11, A-2.9, A-2.3) by path. It is written
when every Phase 2 package has its evidence; the owner then signs G-2 (AP-24).

## Notes for the owner

- The local edit and take-down show at once because a save through the admin purges the page's cache (B-2.3). A
  change made by a script outside the web server (the importer) has no cache to purge: it shows when the cached page
  expires, at most 5 minutes later (`CACHE_SECONDS`).
- Payload's document lock lets the second editor press "Take over". The lock stops two people saving over each other
  without knowing; it does not forbid taking over on purpose. If the owner wants no take-over at all, that is a new
  decision and a change of its own.
