# Production hosting (B-3.3)

How the live site is hosted, how a new build reaches visitors, and the money limit. **Status: HELD.** The code part
is in the repository (`GET /api/cron/fx`, `ops/schedules.md`, this file). The Vercel Pro upgrade, the paid always-on
database, every production setting and every production deploy wait for the owner:

| Approval | What it covers |
|---|---|
| **AP-28** | The spend: Vercel Pro (the free plan is not allowed for commercial use) and a paid always-on PostgreSQL plan on Render in Singapore, within a **written monthly limit** (the running estimate is about 2,300 to 4,200 rupees a month). Also every production redeploy and every scheduled job's trigger (`ops/schedules.md`). |
| **AP-6** | The move of the data to the paid database, and every migration applied to production: one operator, the owner present, a dry run first. |
| **AP-31** | The public launch (the indexing switch). |

## The written monthly limit (AP-28)

| Item | Plan | Monthly limit (the owner writes it here before anything is bought) |
|---|---|---|
| Vercel | Pro | _not set yet_ |
| Render PostgreSQL | paid always-on, Singapore | _not set yet_ |
| Email | a free-tier service the owner picks (AP-20, answered 28 Dec 2026); the code is written for Resend | 0 |
| **Total** | | _not set yet_ |

Nothing is bought, upgraded or switched on until this table has the owner's figures and the date of the yes.

## A new build never reaches visitors by itself

Both people merge into the phase branch without the owner, so a merge must never change what visitors see. In the
production Vercel project:

- Settings → **Environments** → **Production** → **Branch Tracking**: switch **off "Auto-assign Custom Production
  Domains"** (the name in Vercel's documentation, "Promoting a deployment", checked 27 Dec 2026). A merge into the
  phase branch then builds a **Staged** production deployment, and the custom domain stays on the current build.
- Going live is the **owner** pressing **Promote** on that deployment (Deployments → the deployment's menu (…) →
  Promote), after AP-28. Person B never presses Promote or Redeploy in production.
- **Only the custom domain is the live address.** Vercel's generated address `<project>-<team>.vercel.app` always
  follows the newest production build, staged or not, so Shopify's App Proxy, Search Console and every link point at
  the custom domain only, never at a `*.vercel.app` address.
- A staged build uses the production settings, so it can read and change production data: treat it as live, and test
  it only through its own address.
- Scheduled calls (`ops/schedules.md`) stay on the current build until the owner promotes the next one.
- If a promoted build is wrong: **Instant Rollback** to the previous one (Deployments → the previous build → Instant
  Rollback). The owner does it, or says yes to it.
- `vercel.json` (B-2.9) already builds nothing from `main`, `a/...`, `b/...` or any other branch, only `phase-...`.
  Production Branch = the current phase branch.

Proof for the Done when: a harmless merge into the phase branch builds a staged deployment while the custom domain
still serves the old build (screenshot of the Deployments page in the evidence file).

## Before anyone can reach the production address

**The order matters.** Whoever creates the first account becomes the owner, and `/admin` keeps only its own sign-in in
production (the App Proxy signature protects the pages, not the admin). So the owner account exists before Vercel has
the production database's address: every build, even a staged one, gets a public `*.vercel.app` address.

1. **The owner account first.** The production database has every committed migration (next section). Then the same way
   as on staging (`ops/staging.md`, steps 3 and 5): from a clean clone on this computer, against the production
   database, the owner creates their own account (AP-6). Check that `http://localhost:3000/admin` now shows the sign-in
   page and no longer the first-account page. If it does not, stop here. Then every human account enrols its
   authenticator app at `/admin/two-factor` and keeps its recovery codes, **before** step 2: with `ZI_TWO_FACTOR=on` a
   person who has not enrolled can neither sign in nor reset their password.
2. **Then the settings.** The owner enters the production values in Vercel (Production only; Preview and Development
   unticked; nothing on the import screen, as in `ops/staging.md` step 7) and in Render, from the password manager,
   with Person B beside them. Person B never receives them. Names: those of
   `ops/staging.md` with production values, except `ZI_PAGE_GUARD` stays **empty** (the request guard of B-2.4 then
   demands a valid App Proxy signature on every page), `ZI_STAGING_PASSWORD` stays empty, and these are set:
   `SHOPIFY_APP_PROXY_SECRET`, `SHOPIFY_APP_PROXY_SHOP`, `ZI_TWO_FACTOR=on`, `CRON_SECRET` (a new random string of at
   least 16 letters and digits, for the scheduler only; never used for anything else).
3. `ZI_SERVER_URL` = the production admin address (https, no path).
4. Check: a page request without a valid signature gets 403; `/api/health` answers 200 `ok`.

## The database (AP-28, AP-6)

If the owner already moved to a paid database under AP-10, write that here with its date. Otherwise this package is the
move: one operator, the owner present (AP-6), dry run first. **The step-by-step for moving the data is not written
yet:** it depends on the plan the owner chooses (upgrading the database that exists, or a new one), and it is written
and tried on a test copy before the AP-6 session. Either way the production database gets every committed
migration it has not had yet. Where the real (Render) database stood after its last AP-6 session, on 29 Dec 2026
(`team/evidence/B/2026-12-27_AP-6_render-migrations.md` and
`team/evidence/B/2026-12-29_AP-6_alert-contacts-migration.md`):

| Migration | Package | On the real database |
|---|---|---|
| `20261216_161516_initial`, `20261217_031824_two_factor` | B-1.9, B-2.5 | applied |
| `20261223_080932_leads_quote`, `20261224_063810_link_checks`, `20261224_120029_lookup_log` | B-6.12, B-5.4, B-5.2 | applied 27 Dec 2026 |
| `20261226_065340_alert_contacts` | B-6.6 | applied 29 Dec 2026 (pull request 149) |
| `20261229_100000_import_run_rejected` | B-5.6 | **not yet**: the owner decided on 29 Dec 2026 that it goes with the next real load, after a backup, a dry run and a separate yes on that day (`team/evidence/B/2026-12-29_owner-answers.md`) |

## The exchange-rate job first

`GET /api/cron/fx` (`src/app/api/cron/fx/`) is the first schedule to switch on, so the dated rates exist before the
other checks read them. It accepts only `Authorization: Bearer <CRON_SECRET>`, which Vercel's scheduler sends; anyone
else gets 403 and nothing runs. It calls `runFxFetch()` (A-2.8) and answers, never with a rate:

| Answer | Meaning |
|---|---|
| 200 `{"status":"ok","currencies":n,"stale":0}` | the day's rates are stored |
| 502 `{"status":"stale",...}` | at least one stored currency was not confirmed today: the source was down, or it no longer gives that currency (then this answer comes every day). The last dated rates are kept and shown as such |
| 502 `{"status":"no-rates",...}` | the source was down and no rate was ever stored, so there is only the US dollar (this can happen on the first runs) |
| 503 `{"status":"no-source"}` | no rate source is connected in the code. Since A-2.8 the European Central Bank is (AP-21, the owner's yes of 26 Dec 2026), so this answer means that `approvedSource()` in `src/server/fx/source.ts` was set back to none |
| 500 `{"status":"failed"}` | anything else. The route's own log line has only the error code or name. When the database cannot be reached, Payload writes its own line with the driver's message, which can name the database's host or user (not the password): do not paste that line into a chat or an issue |
| 403 `{"status":"refused"}` | wrong or missing credential, or `CRON_SECRET` not set or shorter than 16 characters |

Its trigger is its row in `ops/schedules.md` (held). Done when: a new dated exchange-rate row appears every day for
three days.

## Public launch (AP-31)

After the owner's yes to public launch, when Person A asks in one line (A-3.7), the indexing setting is changed in the
production host's settings, the time is written in `team/PROGRESS_B.md`, and the owner is told in one line that it
reaches visitors only in a new production build, which only the owner promotes (one more production redeploy under
AP-28). The cutover runbook (`ops/runbooks/cutover.md`, Person A's) names both steps.

**Note for the owner:** the guide calls the indexing switch a host setting, but in the repository today it is a
constant in code (`isIndexingOn()` in `src/lib/security-headers.ts`, read when the site is built), so flipping it is a
small code change plus that one promoted build. How it is flipped is settled with Person A before A-3.7.
