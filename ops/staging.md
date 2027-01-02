# Private staging copy (B-2.9)

A private copy of the site on Vercel, in Singapore, with its own staging database, behind one shared password, for
the owner to check pages before anything is public. It holds the catalogue (as drafts, then the brands the owner
activates there) and **no real customer data and no real accounts' passwords**.

**Status: HELD.** The code part is in the repository (`/api/health`, `vercel.json`, this file). Nothing below has
been done yet. Creating the Vercel project, creating the staging database and the first deploy wait for the owner's
yes:

| Approval | What it covers |
|---|---|
| **AP-23** | The staging deployment itself (the steps below, from the database on). Vercel's free Hobby plan is for personal, non-commercial use: before step 1 the owner either accepts **in writing** that a private test copy with no public address and no customer data may stay on the free plan, or approves the Pro plan within a **written monthly limit**. Every staging redeploy after that is Person B's under this yes; anything over the limit, and everything for production, needs AP-28. |
| **AP-5** | The Node version (see "Node version" below). |
| **AP-20** | Switching two-factor on and enrolling every real human account on staging. |

Never on staging: the real (Render) database or its address, a dump of the real database, a real customer, the live
Shopify store's write token, the email key unless the owner chose to enter it (AP-20).

## What is in the repository

| File | What |
|---|---|
| `vercel.json` | Functions run in `sin1` (Singapore) only. Only a `phase-...` branch builds a deployment (`git.deploymentEnabled`: every branch off, then the phase branches on; Vercel builds a branch when any rule that matches it is on). `main`, `a/...`, `b/...`, `owner/...` and every other branch build nothing. No environment values and no schedules are in it. |
| `src/app/api/health/` | `GET /api/health`: `200 {"status":"ok","node":"ok"}` when the app runs and its Node version is supported, `503 {"status":"wrong-node","node":"unsupported"}` otherwise (the exact version is written only to the host's log). Never cached, never touches the database, prints no setting. The request guard lets it through without the password, so a host's uptime check works. |
| `src/proxy.ts` (B-2.4, widened in B-2.9) | With `ZI_PAGE_GUARD=password` every page, `/admin` and every private `/api` route ask for the shared password (`ZI_STAGING_PASSWORD`); a stranger gets the 401 password page and nothing else, so nobody but the team can reach the admin or create the first account. Only `/api/health`, the click beacon and the built files answer without it. Behind the password the admin still asks for its own sign-in. |
| `src/lib/security-headers.ts` (B-2.4) | The indexing switch is off (a constant), so every staging response carries `X-Robots-Tag: noindex, nofollow`. Staging never turns it on. |

## Node version (AP-5)

The owner chose Node **22.24.0** on 28 Dec 2026 (AP-5). `package.json` asks for `^22.24.0`, GitHub's checks run
22.24.0, and `/api/health` accepts 22.24.0 or any later 22.x (Vercel offers only the major version, 22.x, and rolls
patches itself) and answers 503 on anything else. Vercel takes the Node version from `engines.node`, which now maps to
22.x (before this it could have mapped to Node 26). Each person installs Node 22.24.0 on their own computer; until then
`pnpm install` only warns.

## Settings the owner enters in Vercel (names only)

Project → Settings → Environment Variables, environment **Production** of the staging project (staging is that
project's production). Vercel ticks Production, Preview and Development for a new value: **untick Preview and
Development** for every one. The owner types each value from a password manager; Person B never receives them. Never
put a value in this file, in `.env.example` or in a chat. Label each one "staging" in the password manager, so a
staging value is never mixed up with a production one.

| Name | What it is on staging |
|---|---|
| `PAYLOAD_SECRET` | A new long random string (at least 32 characters), only for staging. Never the one of any other copy. |
| `DATABASE_URL` | The **staging** database's address (step 2). Never the real Render database. |
| `ZI_SERVER_URL` | The staging address, such as `https://<project>.vercel.app` (https, no path, no trailing slash). |
| `ZI_PUBLIC_URL` | The same staging address (A-2.5 builds canonical addresses from it; staging is noindex anyway). |
| `ZI_PAGE_GUARD` | `password` |
| `ZI_STAGING_PASSWORD` | One long random shared password (at least 20 characters). Ten wrong tries a minute from one address, or a hundred from all, make the guard wait; these counts are kept in each running copy's memory, so on Vercel they are weaker than they read, and only a long random password keeps staging safe. |
| `ZI_TWO_FACTOR` | Empty at first; `on` after step 9 (AP-20). |
| `RESEND_API_KEY`, `ZI_EMAIL_FROM_ADDRESS`, `ZI_EMAIL_FROM_NAME` | Only if the owner wants password-reset email on staging (AP-20). Empty: no email is sent. |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | Empty on staging (nothing is sent to analytics). |

Left **empty or absent** on staging: `SHOPIFY_LIVE_WRITE_TOKEN`, `SHOPIFY_APP_PROXY_SECRET` (and `_PREVIOUS`),
`ZI_LEADS_SHOPIFY`, `SHOPIFY_LEADS_CUSTOMER_TOKEN`, `ZI_LEAD_RETENTION*`, `ZI_QUOTE_FORM`, `ZI_QUOTE_RETENTION*`,
`ZI_WHATSAPP_API` and the `WHATSAPP_*` names, `ZI_ALERTS`, `ZI_BACKUPS`, `ZI_DB_PUSH`, `PAYLOAD_DROP_DATABASE`,
`PAYLOAD_FORCE_DRIZZLE_PUSH`, `DATABASE_URL_TEST`, `ZI_TEST_DB_NAME`, `ZI_PROXY_TRIAL`.

The two consent forms (B-6.6 save-a-watch alerts, B-6.12 quote form; guide finding 72): `ZI_SAVE_ALERTS=on` and
`ZI_QUOTE_FORM=on` open them on this password-protected staging site and on a computer, even while the consent wording
is still the placeholder, so the owner and counsel can look at them. On the production build without the staging
password the switch is ignored (the form and its route answer 404) until counsel's approved text replaces the
placeholder in the feature's `consent.ts` with a new version name (AP-25, AP-40); the host's log says so once per start
(`[consent] ZI_... is ignored`).

## Steps (all HELD until AP-23)

Person B does them with the owner beside them; the owner enters every value. One operator at a time.

1. **The owner's written choice (AP-23).** Free Hobby plan accepted in writing for a private test copy, or Pro within
   a written monthly limit. Write the choice and the date in `team/PROGRESS_B.md` before going on. Also check whether
   Vercel's own password protection is free on that plan; if it is not (or the owner prefers), the in-app password
   above is used, at no cost.
2. **The staging database.** A separate PostgreSQL 18 database for staging only, in Singapore, created by the owner
   (any cost is under AP-23's limit). Its address goes only into Vercel's settings and into the owner's password
   manager (never in the repository, never a `.env` file, never the real Render address).
3. **A clean clone for the staging steps.** A new clone of the phase branch in its own folder, with **no `.env` or
   `.env.local` file** in it or in any folder above it (Payload's command and the loaders read those files, and a
   clone's `.env` can point at another database). Check with `Get-ChildItem -Force -Filter .env*` in the folder and
   its parents. In that PowerShell window only, the owner types the staging values (`$env:DATABASE_URL`,
   `$env:PAYLOAD_SECRET`, both from the staging entries) and `$env:ZI_PAGE_GUARD = 'off'`; closing the window forgets
   them. Before every command that writes, check which database it will reach without printing the address:
   `node -e "console.log(new URL(process.env.DATABASE_URL).hostname)"` must print the staging database's host
   name, never the Render one. If it prints anything else, stop.
4. **Migrations on the staging database**, in that window: `pnpm payload migrate:status`, then `pnpm payload
   migrate`. Every committed migration, nothing else. Never `ZI_DB_PUSH=true`.
5. **The owner account and the fresh staging accounts, before any deploy.** In the same window, `pnpm dev` starts the
   app on this computer against the staging database. The owner opens `http://localhost:3000/admin` and creates the
   owner account there (whoever creates the first account becomes the owner), so the first-account page is closed
   before staging has any address. Then the second owner, the system account (a new API key made only here, kept in
   the password manager as "staging system key", never a real one) and any editor or sales test accounts. Never a
   copy of a real account.
6. **The catalogue, as drafts**, still against the app on this computer. Brands (A-1.12):
   `pnpm tsx scripts/load-brands.ts --file <saved brands file>`, then the same with `--apply`. Watches (A-1.10): the
   Python loader goes through the app's API, so while `pnpm dev` runs the owner opens a **second** window
   in the same clone (same `.env*` check), sets only `$env:PAYLOAD_SYSTEM_API_KEY` (the staging system key; with
   `ZI_SERVER_URL` empty the loader uses the app on this computer), and runs the watch loader from `importers/`
   without `--env-file` (Person A's `importers/docs/` gives the command): a dry run first, then
   `--apply`. Everything arrives as drafts. Never a dump of the real database. Stop `pnpm dev` and close both windows.
7. **The Vercel project.** Import the GitHub repository, framework Next.js, and **do not enter any value on the
   import screen**: Vercel's first build comes from `main`, which has neither this `vercel.json` nor the widened
   password check, so it must fail for want of settings. Then Settings → Git → Production Branch = the **current
   phase branch** (now `phase-1/data-foundation`; change it when the next phase branch is cut). Then enter the
   settings above (Production only). Node: see "Node version". Do not add a domain: the `*.vercel.app` address stays
   the only one.
8. **The first real deploy (Person B, under AP-23):** Deployments → Create Deployment from the phase branch (or the
   next merge into it builds one). Set `ZI_SERVER_URL` and `ZI_PUBLIC_URL` to the address it got, and redeploy once.
9. **Two-factor (AP-20).** The owner enrols every real human account on staging, then sets `ZI_TWO_FACTOR=on` and
   Person B redeploys. The system account is not affected.
10. **Activate for the checks.** The owner activates, with the Activate button, the brands the Phase 2 gate checks
   need, including the 2,000+ reference brand.
11. **The checks (Done when).**
   - `curl -i <staging address>/api/health` answers `200` and `{"status":"ok","node":"ok"}`.
   - In a private browser window without the password, `<staging address>/` and `<staging address>/admin` show only
     the password page (401), and the response has `X-Robots-Tag: noindex, nofollow`.
   - The owner signs in and sees the hub, a brand page and a watch page, and the activated brands.
   - No real user or customer data is on staging; every human account has two-factor.
   - Screenshots and the `curl` outputs go into Person B's evidence file for B-2.9. Never use `curl -u` or paste an
     `Authorization` header there, and no screenshot shows the system account's API key or an account's fields.

## Redeploying and turning it off

- A merge into the phase branch builds a new staging deployment by itself (Vercel's Git integration). Person B may
  redeploy by hand under AP-23.
- To stop staging at once, the owner deletes the Vercel project (or removes its deployments); the staging database
  can then be deleted too. Nothing else depends on staging.
