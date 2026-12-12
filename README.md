# Zeus Independent

An enquiry-only catalogue of independent watches for Zeus Kicks: Next.js 16, Payload CMS 3 and PostgreSQL.

The specification, plan and evidence are kept by the owner outside this repository; ask the owner for a copy.

## Setup

Needs Node 22 (the version the team agreed) and pnpm 11.

```powershell
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env` and fill it in on your own computer. Never commit `.env`, and never paste its values anywhere. `DATABASE_URL` and `DATABASE_URL_TEST` always name databases on your own computer, never the shared main database.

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
| `pnpm typecheck` | TypeScript check |
| `pnpm lint` | ESLint |
| `pnpm build` | production build |

## Rules that always apply

- Enquiry only: no cart or checkout. Every watch has a WhatsApp button with its `ZI-{handle}` code.
- Nothing is published without a source link.
- Shopify access is read-only.
- Do not put the admin on the internet before two-factor login is switched on.
