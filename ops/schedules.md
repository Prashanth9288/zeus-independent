# Scheduled jobs (B-3.3)

One row for each job that runs by itself. Each job's package names its row here. **Status: every row is HELD.**
Nothing below is scheduled yet: a trigger on a host is a hosting change and needs the owner's yes (AP-28, or AP-14 and
AP-34 for a GitHub workflow). AP-6 covers only the one-off proofs (B-1.14), never a schedule.

How a job is triggered:

- **Vercel cron entry:** a line in `vercel.json` under `"crons"` that calls an address of the app once a day (the
  only kind Vercel's free plan allows; Pro allows more). Vercel calls only the production deployment, with
  `Authorization: Bearer <CRON_SECRET>`; the route answers 403 to anyone else. None is in `vercel.json` yet: the
  entry is added in its own pull request after AP-28. On the staging project (B-2.9) a cron call would also meet the
  staging password and be refused, so staging rates are fetched by hand (`pnpm tsx scripts/fx-fetch.ts`).
- **Render's own feature:** a setting in the Render dashboard (for example the managed database's daily backups).
- **GitHub workflow:** a file in `.github/workflows/` with a `schedule:` trigger, under AP-14 and AP-34.

The standing credential of each job is entered by the owner in that host's own settings, from the password manager,
never in the repository or a chat (as in AP-36). Names only below.

| Job | Package | What runs | Trigger (proposed) | Host | Standing credential (name) | Approval | State |
|---|---|---|---|---|---|---|---|
| Daily exchange rates | A-2.8 (route B-3.3) | `GET /api/cron/fx` calls `runFxFetch()` | Vercel cron `{"path": "/api/cron/fx", "schedule": "30 1 * * *"}` (01:30 UTC, 07:00 in India); switched on **first**, so the dated rates exist before the other checks read them | Vercel (production) | `CRON_SECRET` | AP-28 (the source, the European Central Bank, was approved on 26 Dec 2026 under AP-21) | route built (this package) and its source connected (A-2.8); entry held |
| Photo-address, click-drop and importer checks | B-3.4 (importer checks: A-5.7, B-5.7) | `GET /api/cron/monitoring` calls `runDailyMonitoring()` (`src/server/monitoring/daily.ts`), which runs `runChecks()` | Vercel cron `{"path": "/api/cron/monitoring", "schedule": "30 2 * * *"}` (02:30 UTC, after the rates of 01:30 and after the UTC day it checks has ended) | Vercel (production) | `CRON_SECRET` (the same scheduler credential), `ZI_CLICK_BASELINE_PER_DAY`; for email also `ZI_ALERTS`, `ZI_ALERT_EMAIL_TO`, `RESEND_API_KEY`, `ZI_EMAIL_FROM_ADDRESS` | AP-28; AP-20 for email | route built (2 Jan 2027, B-3.4); entry held (`ops/alerts.md`); open: where the importers' quota check runs, because its files are not on the web host |
| Backup | B-3.8 | `pnpm tsx scripts/backup-production.ts backup` (does nothing unless due; one a day) | Render's own daily backup of the paid database, and/or this script on a machine the owner chooses (hourly trigger is fine: it runs only when due) | Render, or the owner's chosen machine | `ZI_BACKUP_KEY`, `DATABASE_URL`, `ZI_BACKUP_DIR`, `ZI_PG_BIN`, `ZI_BACKUPS=on` | AP-10, AP-28; AP-6 for the first run on the real database | held (`ops/backups.md`). As written, the script refuses the real database on **every** run unless a person types the owner-only switch, so scheduling it there needs a code change and the owner's decision; Render's own backups do not |
| Restore test | B-3.8 | `pnpm tsx scripts/backup-production.ts restore-test` (one a week, into the test database only) | same machine as the backup | the owner's chosen machine | `ZI_BACKUPS=on` (without it the job does nothing and still ends well), `ZI_BACKUP_DIR`, `ZI_BACKUP_KEY`, `DATABASE_URL`, `DATABASE_URL_TEST`, `ZI_TEST_DB_NAME`, `ZI_PG_BIN` | AP-10, AP-28 | held |
| Link check | B-5.4 | `linkCheckJob` in `src/server/monitoring/link-check.ts` | Vercel cron to a route of the `/api/cron/` kind (not built yet), or a GitHub workflow | Vercel, or GitHub | `CRON_SECRET`; from GitHub instead `DATABASE_URL`, `PAYLOAD_SECRET` | AP-28 (or AP-14, AP-34) | held; its table is on the real database since 27 Dec 2026. Open for the owner: each run writes one audit row per address (B-5.4's evidence) |
| Weekly coverage email | B-5.5 | `pnpm exec tsx src/server/market/coverage-report.ts --send` | weekly: a GitHub workflow or a machine the owner chooses; or a Vercel cron to a route of the `/api/cron/` kind (not built yet) | GitHub, the owner's chosen machine, or Vercel | `ZI_COVERAGE_REPORT=email`, `ZI_COVERAGE_REPORT_TO`, `RESEND_API_KEY`, `ZI_EMAIL_FROM_ADDRESS`, `DATABASE_URL`, `PAYLOAD_SECRET`; with a route also `CRON_SECRET` | AP-20, AP-28 (or AP-14, AP-34) | held (dry run unless `--send`) |
| Lead retention | B-5.8 | `pnpm exec tsx src/server/leads/retention.ts --apply` | daily, after the owner's written yes to the period (AP-25) | the host the owner chooses | `ZI_LEAD_RETENTION=live`, `ZI_LEAD_RETENTION_SHOP`, `ZI_LEAD_RETENTION_TOKEN`, `ZI_LEAD_RETENTION_DAYS`, `SHOPIFY_SHOP` | AP-25, AP-36, AP-28 | held (dry run unless `--apply`) |
| Quote retention | B-6.12 | `pnpm exec tsx src/server/leads/quote-retention.ts --apply` | daily, after the owner's written yes to the period and the action (AP-25) | the host the owner chooses | `ZI_QUOTE_RETENTION=on`, `ZI_QUOTE_RETENTION_DAYS`, `ZI_QUOTE_RETENTION_ACTION`, `DATABASE_URL`, `PAYLOAD_SECRET` | AP-25, AP-28 | held (dry run unless `--apply`) |
| Save-alert emails | B-6.6 | `pnpm exec tsx src/server/alerts/sweep.ts --apply` | daily, after the daily market job | the host the owner chooses | `ZI_SAVE_ALERTS=on`, `ZI_PUBLIC_URL`, `PAYLOAD_SECRET`, `RESEND_API_KEY`, `ZI_EMAIL_FROM_ADDRESS`, `DATABASE_URL` | AP-40, AP-25, AP-20, AP-28; AP-6 for its migration | held (dry run unless `--apply`) |
| Save-alert retention | B-6.6 | `pnpm exec tsx src/server/alerts/retention.ts --apply` | daily, after the owner's written yes to the period (AP-25) | the host the owner chooses | `ZI_ALERT_RETENTION=on`, `ZI_ALERT_RETENTION_DAYS`, `DATABASE_URL`, `PAYLOAD_SECRET` | AP-25, AP-28; AP-6 for its migration | held (dry run unless `--apply`) |
| Daily market job | B-5.2 | `.github/workflows/market-daily.yml` calls `POST /api/market/queue` and `/api/market/results` with the system account's key | GitHub workflow, daily | GitHub | `PAYLOAD_SYSTEM_API_KEY` (GitHub secret), `ZI_SERVER_URL` | AP-14, AP-34 (the one file that reaches `main`) | held (the workflow does not exist yet) |
| Monthly change check | A-5.10 | `python -m zi_importers.monthly`, run from `importers/`: every brand's importer, whose runs then wait for a person's approval | monthly, on the computer that runs the importers | the importers' computer (the owner chooses) | `PAYLOAD_SYSTEM_API_KEY`, `ZI_SERVER_URL` | AP-28 for the schedule (AP-35 answered yes on 28 Dec 2026: it belongs in Phase 5 and a person approves every preview) | held |

When a job's trigger is switched on, its package writes the date here and in `team/PROGRESS_B.md`, with the owner's
yes it rests on.
