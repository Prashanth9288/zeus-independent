# Go-live runbook (A-3.4)

**Status: draft, not rehearsed, not read by the owner.** Nothing here may be run before the owner's "approve public
launch" (O-3.1) and AP-29 and AP-31.

Roles: **O** = the owner, **A** = Person A, **B** = Person B.

## Before the day

| # | Who | What | Done when |
|---|---|---|---|
| 1 | A, B | The fresh export (A-3.1) and the extract after the final refresh (B-3.6) are in the shared folder, with their SHA-256 lists | Hashes match |
| 2 | A | Dry run: `pnpm tsx src/server/shopify/redirects.ts --export data/export/<date> --extract <folder> --out redirects.csv` | The list is written |
| 3 | A, O | O reads the list, above all every line with a fallback, and approves it. Keep it as `approved.csv` | O's yes is noted in `team/PROGRESS_A.md` |
| 4 | A | Note today's menu link: **Luxury Watches > Independent Brands** (menu 225231864118), its target and the brand count it shows | Written here: target `…`, count `…` |
| 5 | A | Agree the menu change with whoever else looks after the theme | Agreed |
| 6 | O | Say who can create and revoke the live write token, and have the password manager ready | Ready |

Nobody shares a `/apps/zi/` address before the launch yes.

## The day, in this order

Write the time each step ends. Stop at the first check that fails and go to **Rollback**.

| # | Who | Step | Check after it | Time |
|---|---|---|---|---|
| 1 | A | Repeat the dry run against the approved list: add `--baseline approved.csv` to the command above | "The list matches the approved one." If not: stop, and O approves the difference first | |
| 2 | B | Turn indexing on (today `isIndexingOn()` in `src/lib/security-headers.ts`; B-3.3 names the host setting) | The change is made, nothing is live yet | |
| 3 | O | Promote a new production build (AP-28) | A live `/apps/zi/` page has no `X-Robots-Tag: noindex`; `/apps/zi/sitemap.xml` lists the hub and brands | |
| 4 | O | Create the live write token: read and write on metaobjects, content and online store navigation | Entered only in A's own shell for this run | |
| 5 | A | With O present: the command of step 1 plus `--live --apply --record data/redirects/golive.jsonl` | The last line shows `failed 0` and `left alone 0` | |
| 6 | A | Open five old addresses in a private window: the hub, two brands, two watches, one of them with `#zx=` | Each lands on its new page | |
| 7 | A | Change the menu link to `/apps/zi` and correct the brand count | The menu opens the new hub | |
| 8 | A | Submit `https://zeuskicks.com/apps/zi/sitemap.xml` in Search Console (see `search-and-ads.md`) | Accepted | |
| 9 | O | Revoke the live write token | Revoked; A clears it from the shell | |
| 10 | A | Keep `data/redirects/golive.jsonl` somewhere safe (it is what the rollback reads), and write the go-live time in `team/PROGRESS_A.md` | Copied to the shared folder | |

## Rollback

Do only the steps that match what was done, in this order.

| # | Who | Step | Check |
|---|---|---|---|
| 1 | O | Create a new live write token, as in step 4 | |
| 2 | A | `pnpm tsx src/server/shopify/redirects.ts --rollback data/redirects/golive.jsonl --live` (dry run: read the list) | The list is what step 5 added |
| 3 | A | The same with `--apply` | `failed 0`; the old pages open again |
| 4 | A | Put the menu link and the count back as noted before the day | The menu opens the old hub |
| 5 | A, O | Turn the App Proxy off | `/apps/zi/` answers "not found" |
| 6 | B, O | Turn indexing off: B changes the setting, O promotes a new production build | `noindex` is back |
| 7 | O | Revoke the token | |

If the run of step 5 stopped half way, running it again finishes the pages it had already taken off; the rollback puts
them back either way. This also holds for a change whose answer from Shopify never arrived.

## Rehearsal on the dev store

Not done yet. It needs the dev store (AP-18, AP-19) and a `--record` file of its own. Run the day's steps 1, 5 and 6 and
the whole rollback without `--live`, then write here:

- Date and who: …
- Time for step 5 (all addresses): …
- Time for the rollback: …
- What differed from this page: …
