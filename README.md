# Zeus Independent

An enquiry-only catalogue of independent watches for Zeus Kicks: Next.js 16, Payload CMS 3 and PostgreSQL.

The specification and the plan are kept by the owner outside this repository; ask the owner for a copy. The evidence for each package is in `team/evidence/` (`A/` and `B/`), and `team/OWNERSHIP.md` says who owns which file.

## Setup

Needs Node 22 (`^22.24.0`, the version the team agreed) and pnpm 11.29.0 (pinned in `package.json`).

```powershell
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env` and fill it in on your own computer. Never commit `.env`, and never paste its values anywhere. `DATABASE_URL_TEST` always names a database on your own computer, never the real one. `DATABASE_URL` names the database the app itself uses: your own computer's database while you develop, and the real (online) database only in a session that Person B runs with the owner present (AP-6, `ops/production.md`). Never point tests, resets or schema changes at it.

The database tests erase and rebuild a separate test database on your own computer (its own server and port, for example 55433), never the main one. Create it once, and after a restart start it again:

```powershell
pnpm tsx scripts/local-test-server.ts create
pnpm tsx scripts/local-test-server.ts start
```

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | admin at http://localhost:3000/admin |
| `pnpm test:unit` | owner rules and helpers, no database needed |
| `pnpm test:int` | database tests, in the test database only |
| `pnpm test:e2e` | browser tests (Playwright); run them with no dev server on port 3000 |
| `pnpm typecheck` | TypeScript check |
| `pnpm lint` | ESLint |
| `pnpm build` | production build |
| `pnpm check:ownership` | before a pull request: are all changed files in your own lane (`team/OWNERSHIP.md`)? |
| `pnpm check:secrets` | scans every tracked file for a secret (`--history` also scans what each commit added) |
| `pnpm collab:status` | read-only: where this branch and the other person's branches stand against the phase branch |
| `pnpm generate:types`, `pnpm generate:importmap` | regenerate `src/payload-types.ts` and the admin import map; never merge them by hand |
| `uv run --directory importers pytest -q` | the importers' Python tests (see `importers/README.md`) |

## Rules that always apply

- Enquiry only: no cart or checkout. Every watch has a WhatsApp button with its `ZI-{handle}` code.
- Nothing is published without a source link.
- Shopify access is read-only.
- Do not put the admin on the internet before two-factor login is switched on.
