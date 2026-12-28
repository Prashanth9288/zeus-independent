# Browser tests: switch to the test database once per worker (found in the 29 Dec run)

Date: 29 Dec 2026. Branch `b/e2e-test-db-once`, cut from `origin/phase-1/data-foundation` (aff0f6b). Person B.

## The problem (reproduced)

The full browser run on 29 Dec (`CI=1 pnpm test:e2e`, one worker) had two flaky tests of Person B: compare.spec
"nothing chosen" and page-blocks/quality.spec "view-source: the watch page is real HTML". Each failed with
`pnpm test:e2e did not start: DATABASE_URL_TEST names the main database; DATABASE_URL_TEST signs in with the main login`
and passed on the retry.

Cause: Playwright runs several test files in one worker (one Node process). `click.spec.ts`, `compare.spec.ts` and
`quality.spec.ts` each had their own `useTestDatabase()`, which ran `e2eServerEnv(process.env)` and wrote the result
back into `process.env`. After the first file, `DATABASE_URL` already names the test database, so the next file's check
compares the test address with itself and (rightly) refuses. The retry passed only because it gets a fresh worker.
Nothing was ever written to the wrong database: the check failed closed.

## The fix

| File | Change |
|---|---|
| `tests/e2e/page-blocks/test-database.ts` (new) | One shared `useTestDatabase(env, worker)`. The first call runs the full check, switches, and remembers the main address it replaced (in this process only, never printed). Each later call runs the same full check again with that address put back, and passes only when `DATABASE_URL` is still the address the check picks and no setting the check leaves out (`PG*`, the erase settings) has come back. A harmless new setting is allowed. |
| `tests/e2e/enquiry/click.spec.ts`, `tests/e2e/page-blocks/compare.spec.ts`, `tests/e2e/page-blocks/quality.spec.ts` | The local copy is removed; each imports the shared helper. The call sites are unchanged. |
| `tests/unit/page-blocks/e2e-test-database.test.ts` (new) | 10 tests: the switch, a second call in the same worker, bad settings refused on the first call, a changed `DATABASE_URL`, a returned `PGHOST`, an erase setting, the test address changed to the main login, a harmless setting allowed, the default worker state, no address or password in an error. |

`scripts/e2e-guard.ts`, `src/lib/test-database.ts`, `tests/integration/setup.ts` and `playwright.config.ts` are not
changed. Person A's `tests/e2e/pages/` does not call `e2eServerEnv` and is not touched.

## Test first, then the breaks

| Step | Command | Result |
|---|---|---|
| Red (helper = the old code, moved) | `pnpm exec vitest run --project unit --pool=threads --maxWorkers=1 tests/unit/page-blocks/e2e-test-database.test.ts` | 3 failed, 3 passed; the second call fails with the same message as the browser run |
| Green (first version) | same | 6 passed |
| Breaks (first version) | run-once step skipped / change check skipped | 3 failed / 2 failed; restored: 6 passed |
| Code review finding, red | 4 new tests, same command | 1 failed (a setting Playwright adds after the switch was refused) |
| Green (final) | same | 10 passed |
| Break 1 (no check for a returned PG* or erase setting) | same | 2 failed |
| Break 2 (a later call checks nothing) | same | 4 failed; restored: 10 passed |

## Checks

| Check | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | 0 errors, 24 warnings (none in these files) |
| `pnpm exec vitest run --project unit --pool=threads --maxWorkers=1` | 145 files, 3246 tests passed (first version); 145 files, 3250 tests passed (final version f3b98b1) |
| `pnpm test:int` (main folder, heavy lock, guarded test database) | 42 files, 551 passed, 4 skipped |
| `node scripts/check-secrets.mjs` | PASS (864 tracked files) |
| `node scripts/check-ownership.mjs origin/phase-1/data-foundation` | PASS, every file Person B's |
| Browser tests: `CI=1 pnpm test:e2e tests/e2e/enquiry/click.spec.ts tests/e2e/page-blocks/compare.spec.ts tests/e2e/page-blocks/quality.spec.ts --retries=0` (main folder, heavy lock, guarded test database, final version f3b98b1) | 23 passed, 3 skipped by design (no measurement ID on a local server; two speed checks need a production build), 0 failed, 0 flaky, 5.5 min. The first try that day stopped before any test: the server did not answer within the 60 s `webServer` limit with about 70 MB of memory free (that limit is held for the owner) |

## Reviews

- Security reviewer: no important finding; no order of calls lets a worker reach Payload with a non-test address or a
  PG*/erase setting. Nit not taken: another piece of code in the worker could plant the "switched" mark; that needs
  deliberate code that could call the database directly anyway, and a module variable instead could bring the bug back
  if Playwright loads the module again for each file.
- Code reviewer: one important finding, fixed test-first (Playwright sets `BROWSERSLIST_IGNORE_OLD_DATA` in the worker
  when it compiles a file, `playwright/lib/common/index.js:1059`; refusing every change would have made the run flaky
  again). Nits done: a test of the default worker state; the comment reworded.

## Second branch (GitGuardian)

The first pull request (#146, branch `b/e2e-test-db-once`) passed CI, but GitGuardian marked line 16 of the unit test
as a "Generic Password": a made-up value under the name `PGPASSWORD`. A pushed branch is never rewritten, so the same
final code went into one clean commit on `b/e2e-test-db-once-v2`, cut from the phase branch, with the made-up PG
setting renamed to `PGUSER` (the test still proves that PG* settings are dropped). #146 was closed with a pointer.
The owner can mark GitGuardian incident 44436260 as a false positive (test data) whenever convenient.
