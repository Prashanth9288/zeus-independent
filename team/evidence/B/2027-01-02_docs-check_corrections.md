# Documentation check of 2 Jan 2027: the corrections in Person B's files

Person B (lane 4 assistant) · 2 Jan 2027 · branch `b/docs-check-2027-01-02` (cut from `phase-1/data-foundation` at
bbfde4a9)

This is not a numbered package of `PERSON_B_GUIDE_v5.md`. The owner asked on 2 Jan 2027 for a check that everything is
written down correctly in the repository's documents. Reading agents compared each document with the code, the merged
pull requests and the evidence files. They found 23 gaps (2 high, 7 medium, 14 low): 13 in Person B's files, 5 in
Person A's, 5 for the owner. An independent check then tried to refute the findings. This pull request fixes the
Person B ones that are plain facts. It changes no behaviour: two comments in `src/` and otherwise only Markdown.

## What was wrong, and what it says now

Every new statement below was checked against the source named beside it.

| File | What was wrong | What it says now (source) |
|---|---|---|
| `ops/production.md` | Said "where the real (Render) database stood on 27 Dec 2026" and listed `alert_contacts` as not applied | "after its last AP-6 session, on 29 Dec 2026"; `alert_contacts` applied 29 Dec 2026 (pull request 149, `team/evidence/B/2026-12-29_AP-6_alert-contacts-migration.md`); a new row for `20261229_100000_import_run_rejected` (B-5.6): not applied, the owner's answer of 29 Dec is "with the next real load, after a backup, a dry run and a separate yes on that day" |
| `team/contracts/data-model.md`, migrations | Said `leads_quote`, `link_checks`, `lookup_log` and `alert_contacts` were "not yet" on the real database | Applied 27 Dec 2026 (the first three, `team/evidence/B/2026-12-27_AP-6_render-migrations.md`) and 29 Dec 2026 (`alert_contacts`). A paragraph states the count: seven migrations exist (`src/migrations`), six are on the real database, `20261229_100000_import_run_rejected` is not |
| `team/contracts/data-model.md`, two sections missing | Nothing in the contract described the `users` table or the brand policy file although pages and importers rely on both | New "Users and roles (ADM-7, B-2.5)": the `role`, `apiKey` and five two-factor fields of `src/collections/Users.ts`, the four roles and their actions from `src/access/roles.ts`, the last-owner rule. New "Brand policy lists (contract C3)": the five keys of `src/domain/rules/brand-policy.json` with the function that reads each in `brand-policy.ts`, and the wording-pending list that stays in the `.ts` file |
| `team/contracts/widgets.md` | `track()` comment said it only logs; `COMPARE_PATH` was described as waiting for Person A; the public `/api` routes were not listed; `Photo.credit` and `Photo.sourceUrl` had no source | `track()` also sends a GA4 event when `NEXT_PUBLIC_GA4_MEASUREMENT_ID` is valid (`src/lib/analytics.ts`, B-2.1); `COMPARE_PATH` is `/compare`, the value `comparePath()` in `src/lib/seo/paths.ts` returns; six public routes as in `PUBLIC_API` (`src/server/security/page-guard.ts`), the three form routes answer 404 while their switch is off and the unsubscribe route always answers; the two photo fields are the `images` table fields in `src/collections/Images.ts` |
| `team/contracts/README.md` | Lines 19-20 said two contract files were still to be written | All five contract files exist |
| `ops/legal/review-pack.md`, `ops/legal/international-terms.md` | Said pull requests 93 and 101 were "not yet merged" | "merged on 28 Dec 2026" |
| `ops/staging.md` | Did not list the three settings the staging photo upload needs | One row: `SHOPIFY_DEV_SHOP`, `SHOPIFY_DEV_WRITE_TOKEN`, `SHOPIFY_SHOP` (AP-19, issue 142); cherry-picked from the unpushed local commit 601455db of `b/2.14-resilience-spec`, now commit b0c81c4c |
| `src/server/queries/types.ts` (comment) | Did not say where `Photo.credit` and `Photo.sourceUrl` come from | "credit and sourceUrl are the Images fields of the same names (src/collections/Images.ts)" |
| `src/domain/rules/compare.ts` (comment) | Said the path waits until Person A's `paths.ts` has `comparePath()` | "the same value as comparePath() in src/lib/seo/paths.ts" (the value and the code are unchanged) |
| `README.md` | Said the evidence is kept outside the repository; "Node 22 and pnpm 11"; said `DATABASE_URL` always names a database on your own computer; listed six commands | Evidence is in `team/evidence/` and `team/OWNERSHIP.md` says who owns what; Node `^22.24.0` and pnpm 11.29.0 as in `package.json` (`engines`, `packageManager`); `DATABASE_URL_TEST` is always local, `DATABASE_URL` is the real database only in an AP-6 session with the owner; the table also lists `test:e2e`, `check:ownership`, `check:secrets`, `collab:status`, `generate:types`, `generate:importmap` and the importers' `uv run --directory importers pytest -q` (all read from `package.json`, `scripts/` and `importers/README.md`) |
| `team/PROGRESS_B.md` | Two rows of 25 Dec 2026 said only "done", without the merge; six pieces of merged work had evidence but no row | The two rows of 25 Dec say where they merged: the PR-target guard workflow as PR #85 (1a45ecd2) and the sync-radar fix as PR #84 (e936ad56), both on 26 Dec 2026. Six rows added, dated 2 Jan 2027, saying "row added later" where that is the case: B-1.0 (1e85aab1), B-1.2 (609a6ad8, no pull request), B-1.8 (5141353f), B-1.10 (8273727f), the B-2.8 / B-2.6 / B-2.1 follow-ups (PR #107, d1b1b866), B-1.16 pre-gate findings 4 and 5 (PR #171, 092971e2; gate 1 itself still held). One more row for this pull request is added with it |

## What I left as it is, and why

- **`PROGRESS_B.md`, "guide section 10, AP-17".** The check suggested "section 9". `PERSON_B_GUIDE_v5.md` has
  "# 10. The owner's approvals", so the row is right. (In the handover guides of 30 Dec the approvals are section 9.)
- **`PROGRESS_B.md`, the row that still says B-1.16 is in progress (line 12).** It is history, dated 2026-12-16. The row
  added today carries the later facts.
- **`.claude/CLAUDE.md` and `team/OWNERSHIP.md`.** Their command table (lines 50, 58, 60), the lane text (OWNERSHIP
  lines 3 and 11) and four unused rows (OWNERSHIP lines 23, 65, 127, 181) are stale since cross-lane pull requests
  (#154). A rule file changes only with the owner's yes, in its own tiny pull request. They are on the owner list in
  the status report of 2 Jan 2027.
- **`team/contracts/README.md`, lines 4-6** (how a contract file changes when the work is delegated). The same: it
  describes a rule, so the owner decides.
- **Person A's files.** `.env.example` (A block), `team/PROGRESS_A.md`, `team/contracts/pages-and-photos.md`,
  `team/contracts/importers.md`, `importers/README.md`: the exact fixes are in the issue "[for A] Documentation fixes
  in Person A's files (check of 2 Jan 2027)". Person B does not edit them.
- **The owner's own documents** (the handover guides after 30 Dec, the older status documents that are not marked as
  replaced, who the owner is in the identity records, one list of all approvals, the repository's visibility): listed
  for the owner in the status report.

## Rulings

- **Ruling: no new test for the text of a document.** Nothing here changes behaviour, so there is no failing test to
  write first. Each statement was checked against the code or the evidence named beside it instead. Cost if wrong: a
  document can drift again.
- **Ruling: a branch without a package number.** The check is not a package, so the branch is
  `b/docs-check-2027-01-02`. The ownership script only needs the `b/` start.
- **Ruling: `users` and the brand lists are described in the contract, not only in code comments.** Person A's pages
  and the importers depend on both; a contract file is where they look. Cost if wrong: a contract line that repeats
  the code and can go out of date (the source file is named in each line so it can be checked).

## Checks (real output)

Run in `C:/zeus_worktrees/b-work-2027-01-02`, Node v22.23.5 (the repository wants `^22.24.0`; pnpm warns and carries on).

First run, on the tree with all corrections except the last three (`README.md`, the two new sections of
`data-model.md`, the `compare.ts` comment):

```
typecheck   exit 0 (71 s)
lint        exit 0: 28 problems (0 errors, 28 warnings)  (68 s)
unit        Test Files 153 passed (153); Tests 3491 passed (3491); Duration 353 s
secrets     check:secrets: PASS (932 tracked files)
```

Second run, after the two new sections of `data-model.md` and the `compare.ts` comment were in (the last wording edits
to `README.md`, this file and the progress row came after it; no test, script or workflow reads those three: a search
of `tests/`, `scripts/`, `src/` and `.github/` found no reader of the progress files or the evidence folder, and the
only README a test reads is `ops/seo-copy/README.md`):

```
typecheck   exit 0 (56 s)
lint        exit 0: 28 problems (0 errors, 28 warnings)  (128 s)
doc tests   Test Files 9 passed (9); Tests 144 passed (144)
            (whatsapp, stubs, seo-copy, legal-review-pack, hold-text, extract-loaded-rows,
             activation/hold-reasons-field, page-blocks/compare, pages/compare-route)
secrets     check:secrets: PASS (932 tracked files)
```

The 28 lint warnings are the same 28 as on the phase branch before this change (unused arguments in older files).

Not run, and why: the integration tests (`pnpm test:int`) need a test database server and none was running on this
computer (its server on port 55433 is the owner's and was left as it was); the pull request's `checks` job on GitHub
runs them. The browser tests (`pnpm test:e2e`) are not run by an assistant. Neither can be changed by this pull
request: no `.ts` line changed except two comments.

## Still open after this pull request

The status reports of 2 Jan 2027 in the owner's documents folder (`team_split/status_docs_2027-01-02/`) list what is
pending for Person A and for Person B, the questions for the owner, and the approvals still open.
