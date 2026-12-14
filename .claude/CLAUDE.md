# Zeus Independent: shared rules for both assistants

Read by the assistants of Person A and Person B. First version written in package B-1.1 (covered by AP-2); every later
change needs the owner's yes and arrives in its own tiny pull request. The full rules are in each person's guide
(`PERSON_A_GUIDE_v5.md` / `PERSON_B_GUIDE_v5.md`, sections 4, 7 and 8) and in `team/OWNERSHIP.md`.

## Hard stops (stop and ask the owner; never work around one)

1. Never open, read, print, copy, search or edit `.env` or any `.env.*` file except `.env.example` (names only). Never
   print, paste or commit a secret, a full database address or a real customer's details; use made-up test values.
2. Never push to `main`, `master`, `prod`, `production` or any `phase-` branch; never force-push; never rewrite a pushed
   branch (no rebase, no reset of pushed commits); never use `--no-verify`; never change `core.hooksPath` or other git
   configuration. Commit only when your person tells you to. Never deploy without the owner's yes.
3. Never change anything in the live Shopify store, theme, products, feeds or ads. The default is zero Shopify writes.
4. Never touch the real (Render) database. Only Person B runs a real-database step, with the owner present, after a dry
   run (AP-6). `pnpm test:int` erases and rebuilds only your own test database; never loosen the test-database guard
   (`tests/integration/setup.ts`, `src/lib/test-database.ts`, the three test-database scripts and their tests).
5. Never edit, delete or rewrite a migration to silence an error. Only Person B creates migrations, from the merged
   phase branch.
6. Never buy anything, start a paid trial or turn on a paid plan without the owner's approval and a written limit.
7. Never work around a robots.txt file, a bot check, a human check or a block; stop, report and exit.
8. Never copy brand or supplier text word for word; never put a price offer in structured data; prices stay blank until
   the owner approves them.
9. Never mark work done without running its check and writing its evidence file. If anything differs from the guide,
   stop and tell the owner before changing anything.
10. Never edit the reference folders (earlier scraping projects, the second pipeline engine, the external tools folder).

## Lanes: who owns which file

Every path has one owner in `team/OWNERSHIP.md` (longest matching row wins). Edit only your own person's paths; read
everything. Need a change in the other person's file? Open an issue `[for A] ...` or `[for B] ...` with the exact text;
never edit it, not even one line.

- **Person A** (branches `a/<number>-<short-name>`): the Shopify copy code, photos, the Python importers (`importers/`),
  exchange rates and currency switcher, the design system (`src/styles/`, `src/components/ui/`), the hub and brand pages
  and every public route file in `src/app/(frontend)/`.
- **Person B** (branches `b/<number>-<short-name>`): the tables (`src/collections/`), pure rules (`src/domain/rules/`),
  migrations, audit log, enquiry and watch-page blocks (`src/features/enquiry/`, `src/features/watch-detail/`, ...),
  page-data layer (`src/server/queries/`), security, hosting, backups, alerts, the market-note code, the scaffold files
  (`.claude/`, `.github/`, `.githooks/`, `scripts/check-ownership.mjs`, `team/OWNERSHIP.md`) and the test runner settings.
- **Shared files:** `package.json` and `pnpm-lock.yaml` change only in a tiny pull request `deps: add <library> for
  <package id>`; `pnpm-workspace.yaml` only alone and with the owner's yes; `.env.example` names only, each person under
  their own heading (`# --- A ---` / `# --- B ---`); `src/payload-types.ts` and `importMap.js` are regenerated, never
  merged by hand.
- Tests: each person adds only new test files in their own test folders. A `.tsx` test starts with
  `// @vitest-environment jsdom`. Write the failing test first and watch it fail; never weaken or delete a test.
- Pages read data only through the page-data functions in `src/server/queries/`; contracts live in `team/contracts/`,
  one writer per file.

## Commands (Windows, pnpm 11, Node 22)

| Command | When |
|---|---|
| `pnpm install --frozen-lockfile` | after every merge of the phase branch |
| `pnpm typecheck` | before every commit |
| `pnpm lint` | before every commit |
| `pnpm test:unit` | before every commit; needs no database |
| `node scripts/check-ownership.mjs [phase branch]` | before every pull request (becomes `pnpm check:ownership` once the package.json line is merged) |
| `pnpm test:int` | only with your own test database running, when a table, access rule or hook changed |
| `pnpm test:e2e` | only after B-1.1's Playwright change is merged, with no dev server on port 3000 |
| `git fetch origin` then `git merge origin/<phase branch>` | every morning and before a pull request (never rebase) |
| `git fetch origin && git merge origin/<phase branch>`, then push again | when the push hook or the guard says no phase branch is an ancestor (the phase branch moved on) |

Each person turns on the push hook once per clone with `git config core.hooksPath .githooks` (a person does this, not
an assistant). The pull request goes into the phase branch the branch was cut from, filled in with
`.github/pull_request_template.md`; the evidence file goes to `team/evidence/A/` or `team/evidence/B/`.
