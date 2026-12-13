# Ownership table

Every file and folder has exactly one owner. Person A and Person B each edit only their own paths and may read everything; a change to a path that is not yours is asked for with an issue (`[for A] ...` or `[for B] ...`). Source: `PERSON_B_GUIDE_v5.md` and `PERSON_A_GUIDE_v5.md`, section 4 (first version, B-1.1, covered by AP-2).

How the guard reads this file (`node scripts/check-ownership.mjs [phase branch]`, later `pnpm check:ownership`):

- The guard reads this table from `origin/<phase branch>`, never from the branch being checked. A change to this file is its own tiny pull request from a `b/` branch or the owner's branch, and it needs the owner's yes.
- Only the rows of the table below count. The first cell is the path between backticks: a path ending in `/` is a folder and covers everything inside it; any other path is one file. Paths are compared as plain text (brackets and parentheses are literal).
- The owner of a path is the longest matching row, so a file row beats a folder row, and a deeper folder beats a shallower one.
- A path that no row covers fails every branch: ask the owner (`[for B] ownership row: <path> (<package id>)`).
- Owner `A` or `B`: an `a/` branch may not touch B's paths and a `b/` branch may not touch A's. Owner `shared`: the rules of section 4.3 apply (generated files are regenerated; `package.json` and `pnpm-lock.yaml` change only on their own; `pnpm-workspace.yaml` changes only alone and needs the owner's yes; `.env.example` takes names only, each person under their own heading).

The table has 173 rows: 87 of Person B, 80 of Person A and 6 shared.

| Path | Owner | What it is |
|---|---|---|
| `.claude/CLAUDE.md` | B | Shared rules for both assistants; changes need the owner's OK |
| `.claude/settings.json` | B | Deny rules for both assistants: git push to protected and phase branches, force pushes, `--no-verify`, changes to `core.hooksPath`, and reading or editing `.env` files |
| `.gitattributes` | B | Same line endings on every computer, and the union rule for the two progress files (created in the baseline commit) |
| `.githooks/` | B | Pre-push hook that refuses pushes to main, master, prod, production and any `phase-` branch, any push that is not a fast-forward, and any push for which the ownership guard fails |
| `.github/` | B | CODEOWNERS, pull request template |
| `.github/workflows/ci.yml` | B | Automatic checks on GitHub |
| `.github/workflows/market-daily.yml` | B | Daily market-note job (only if the owner chooses the free GitHub option, AP-34) |
| `.gitignore` | B | Changed in the baseline commit; later changes need the owner's OK |
| `.prettierrc.json` | B | Code formatting settings |
| `.vscode/` | B | Shared editor settings |
| `README.md` | B | Project readme (reworded in the baseline commit) |
| `eslint.config.mjs` | B | Lint. Per-area rule files live in eslint/ |
| `eslint/` | B | Per-area lint rules |
| `importers/tests/test_reconcile.py` | B | Reconcile tests (inside Person A's folder) |
| `importers/zi_importers/migrate/reconcile.py` | B | The per-brand reconcile table (B runs it against the real database) (inside Person A's folder) |
| `next.config.ts` | B | Next.js settings; the security package makes it return securityHeaders() |
| `ops/` | B | Hosting, schedules, backups, checks, legal packs, decisions (folder with both people's files) |
| `playwright.config.ts` | B | End-to-end settings; the scaffold makes it start only against the guarded test database |
| `scripts/` | B | Command-line scripts; each file has one owner (folder with both people's files) |
| `scripts/check-ownership.mjs` | B | Ownership guard: fails a branch that touches the other person's files |
| `scripts/fresh-clone-check.ps1` | B | Checks a new clone installs, builds and tests |
| `scripts/local-test-server.ts` | B | Test-database guard: owner's OK for any change |
| `scripts/provision-test-database.ts` | B | Test-database guard: owner's OK for any change |
| `scripts/test-database-setup.ts` | B | Test-database guard: owner's OK for any change |
| `src/access/` | B | Roles and permissions. Task 7 (built by Person B) until merged |
| `src/admin-screens-b.ts` | B | Person B's list of custom admin screens |
| `src/admin-screens.ts` | B | Index of the custom admin screens, read by payload.config.ts; it imports the two lists below |
| `src/app/(payload)/` | B | Payload's own admin files (folder with both people's files) |
| `src/app/api/` | B | API routes; each sub-folder has one owner (folder with both people's files) |
| `src/auth/` | B | Two-factor login |
| `src/collections/` | B | Catalogue and evidence tables (folder with both people's files) |
| `src/collections/registry-b.ts` | B | Person B's list of collections |
| `src/components/admin/` | B | Custom admin screens; each file has one owner (folder with both people's files) |
| `src/components/admin/ImportPreview.tsx` | B | Import preview screen (ADM-2); B-1.4 builds the stand-in, B-1.5 registers it and B-5.6 replaces its insides |
| `src/components/admin/LeadLookup.tsx` | B | Code lookup for sales (LEAD-2) |
| `src/components/admin/MarketQueue.tsx` | B | Market-note queue (ADM-5) |
| `src/components/admin/StaleReport.tsx` | B | Stale-data report (ADM-8) |
| `src/components/admin/TwoFactor.tsx` | B | Two-factor screens |
| `src/domain/market-note/` | B | Market-note rules engine |
| `src/domain/rules/` | B | Pure business rules (brand policy, handles, estimates, diff, activation) (folder with both people's files) |
| `src/domain/whatsapp/` | B | WhatsApp message and code builders |
| `src/features/compare/` | B | Compare up to 3 watches (Phase 6) |
| `src/features/enquiry/` | B | Enquire, Quote and Sell buttons |
| `src/features/instagram-feed/` | B | Instagram feed block |
| `src/features/legal/` | B | Footer, approved wording, disclaimer, duties note, estimate labels, photo credit and removal line (`PhotoCredit`) |
| `src/features/quote-form/` | B | Optional quote form (LEAD-4, Phase 6) |
| `src/features/save-alerts/` | B | Save a watch / alerts (PUB-15, Phase 6) |
| `src/features/watch-detail/` | B | Watch page parts: detail sheet, value chart |
| `src/fields/` | B | Shared field helpers |
| `src/hooks/` | B | Save-time rules (folder with both people's files) |
| `src/lib/` | B | Shared helpers: env, test-database guard, security headers, rate limit, email, analytics (the search-engine builders in src/lib/seo/ are A's) (folder with both people's files) |
| `src/lib/test-database.ts` | B | Test-database guard: owner's OK for any change |
| `src/migrations/` | B | Migration owner. Created only from the merged phase branch; never edit or delete one |
| `src/payload.config.ts` | B | Config owner. Frozen after the tables package; later changes go only through collections/index.ts, plugins/index.ts and admin-screens.ts. The lines that call assertResetAllowed and the database push settings follow the test-database rule: owner's OK for any change |
| `src/plugins/` | B | Audit plugin, cache-purge plugin and other config plugins |
| `src/proxy.ts` | B | Request guard for page routes: in production it refuses a request without a valid App Proxy signature; staging uses the shared password; local development is open |
| `src/server/alerts/` | B | Save-a-watch alerts (Phase 6) |
| `src/server/imports/` | B | Import preview and apply |
| `src/server/leads/` | B | Enquiry clicks, code lookup, lead storage |
| `src/server/legal/` | B | Photo-rights report and other legal-review helpers |
| `src/server/market/` | B | Market-note queue, writer and reports |
| `src/server/migration/` | B | Model grouping (B); the brand loader file inside is A's (folder with both people's files) |
| `src/server/monitoring/` | B | Logs and alerts |
| `src/server/queries/` | B | Page data functions with cache tags |
| `src/server/redirects/` | B | Finds renamed handles from the redirects table |
| `src/server/security/` | B | App Proxy signature check |
| `team/OWNERSHIP.md` | B | This ownership table in the repository. The guard reads it from the phase branch, so a change to it is its own tiny pull request and needs the owner's yes |
| `team/PROGRESS_B.md` | B | B's progress log |
| `team/contracts/` | B | Written agreements between the two people; each file has one producer (folder with both people's files) |
| `team/contracts/data-model.md` | B | Table and field names, and the extract of loaded rows |
| `team/contracts/widgets.md` | B | B's components and functions that A calls |
| `team/evidence/B/` | B | B's evidence files, one per work package |
| `tests/` | B | Each person adds only NEW test files for their own area; shared setup is the owner's guard (folder with both people's files) |
| `tests/e2e/enquiry/` | B | Enquiry flow and resilience end-to-end tests |
| `tests/e2e/page-blocks/` | B | End-to-end tests of the watch and legal pages |
| `tests/integration/imports.int.test.ts` | B | Import apply tests |
| `tests/integration/setup.ts` | B | Erase guard. Owner's OK for any change; never loosen |
| `tests/integration/test-database.int.test.ts` | B | Test-database guard test: owner's OK for any change |
| `tests/unit/imports/` | B | Import preview tests |
| `tests/unit/ownership-guard.test.ts` | B | Ownership guard tests |
| `tests/unit/page-blocks/` | B | Tests of the watch, legal, compare and feed blocks |
| `tests/unit/test-database-setup.test.ts` | B | Test-database guard test: owner's OK for any change |
| `tests/unit/test-database.test.ts` | B | Test-database guard test: owner's OK for any change |
| `tests/vectors/web-link.json` | B | Shared examples; TypeScript and Python tests both read them |
| `tsconfig.json` | B | TypeScript settings |
| `vercel.json` | B | Hosting settings |
| `vitest.config.mts` | B | Test runner settings |
| `components.json` | A | shadcn/ui settings (design system) |
| `importers/` | A | Python project, all of it Person A's except two files of the reconcile step (B runs it against the real database); B asks for a library through an issue titled [for A] deps: add `<library> <version>` for `<package id>` (folder with both people's files) |
| `importers/README.md` | A | Importer guide |
| `importers/configs/` | A | One settings file per brand |
| `importers/docs/` | A | Importer runbooks |
| `importers/tests/` | A | Python tests; the reconcile test is B's (folder with both people's files) |
| `importers/tests/sourcing/` | A | Importer and collector tests with saved pages ('samples', never 'data') |
| `importers/zi_importers/common/` | A | Shared Python helpers: the Shopify reader, link rules, the polite fetcher |
| `importers/zi_importers/common/blocks.py` | A | Bot-check and block detection |
| `importers/zi_importers/common/http.py` | A | Polite fetcher |
| `importers/zi_importers/common/robots.py` | A | robots.txt and crawl delays |
| `importers/zi_importers/common/throttle.py` | A | Daily limits and spacing |
| `importers/zi_importers/common/url_safety.py` | A | Only public https addresses |
| `importers/zi_importers/config.py` | A | Reads brand configuration files |
| `importers/zi_importers/market/` | A | Market listing collector |
| `importers/zi_importers/migrate/` | A | Shopify copy, clean, load, spot check (Tasks 11 to 14); the reconcile step is B's (folder with both people's files) |
| `importers/zi_importers/migrate/spot_check.py` | A | The 100-watch spot check (uses A's fetcher) |
| `importers/zi_importers/monthly.py` | A | Monthly change check |
| `importers/zi_importers/runner.py` | A | Runs a brand configuration |
| `importers/zi_importers/sources/` | A | One importer per source type |
| `ops/decisions/paid-market-data.md` | A | Paid market-data decision pack (inside one of Person B's folders) |
| `ops/runbooks/` | A | Go-live runbook (inside one of Person B's folders) |
| `postcss.config.mjs` | A | CSS build (design system) |
| `public/` | A | Static files |
| `scripts/fx-fetch.ts` | A | Exchange-rate command (inside one of Person B's folders) |
| `scripts/load-brands.ts` | A | Brand loader command (inside one of Person B's folders) |
| `scripts/under-retail-evidence.ts` | A | Under-retail evidence script (inside one of Person B's folders) |
| `src/admin-screens-a.ts` | A | Person A's list of custom admin screens |
| `src/app/(frontend)/` | A | All public page routes: layout, hub, brand, watch, legal, loading, error, not-found. Each route file is a thin wrapper that calls one feature component; A-2.1 (the layout) and A-2.3 (the page routes) write all of them against Person B's stand-ins (B-1.4), so B never edits a route file (a change a page needs is asked for with an issue titled [for A] route: ..., and Person A makes it in a tiny pull request). layout.tsx and page.tsx are Task 7's until merged |
| `src/app/(payload)/custom.scss` | A | One line that loads admin.scss (inside one of Person B's folders) |
| `src/app/api/activation/` | A | Activation endpoint (inside one of Person B's folders) |
| `src/app/api/photos/` | A | Photo upload and take-down endpoints (inside one of Person B's folders) |
| `src/app/robots.ts` | A | robots rules; the indexing switch follows AP-31 |
| `src/app/sitemap.ts` | A | Sitemap (PUB-12); built with the search-engine pieces |
| `src/collections/Images.ts` | A | Photos table (inside one of Person B's folders) |
| `src/collections/registry-a.ts` | A | Person A's list of collections; B's index imports it once (inside one of Person B's folders) |
| `src/components/admin/ActivateBrandButton.tsx` | A | Activate brand button (inside one of Person B's folders) |
| `src/components/admin/PhotoUploader.tsx` | A | Photo upload and fetch-by-link (inside one of Person B's folders) |
| `src/components/admin/TakeDownButton.tsx` | A | Photo take-down button (inside one of Person B's folders) |
| `src/components/ui/` | A | Shared interface pieces (shadcn/ui) |
| `src/domain/currency/` | A | Currency conversion and formatting |
| `src/domain/rules/activation-batch.ts` | A | Activation planner (pure rules) (inside one of Person B's folders) |
| `src/domain/rules/image-link.ts` | A | Photo link rule (inside one of Person B's folders) |
| `src/domain/rules/image-rights.ts` | A | Photo permission rule (built in Task 5) (inside one of Person B's folders) |
| `src/features/brand-gallery/` | A | Brand page parts (cards, filters, pills, #zx= script) |
| `src/features/currency-switcher/` | A | Currency selector and the Money display |
| `src/features/hub/` | A | Hub page parts |
| `src/hooks/check-image-link.ts` | A | Photo link check (inside one of Person B's folders) |
| `src/lib/seo/` | A | Search-engine metadata and structured-data builders (inside one of Person B's folders) |
| `src/server/activation/` | A | Activate brand service |
| `src/server/fx/` | A | Daily exchange rates |
| `src/server/importer-alerts/` | A | Importer and quota alerts (they use B's alert plumbing) |
| `src/server/migration/load-brands.ts` | A | Brand loader (inside one of Person B's folders) |
| `src/server/photos/` | A | Photo take-down, upload and copy |
| `src/server/shopify/` | A | Person A's Shopify code only: the photo upload writer and the redirect script |
| `src/styles/` | A | All stylesheets; site.css and admin/admin.scss |
| `team/PROGRESS_A.md` | A | A's progress log |
| `team/contracts/importers.md` | A | Market-listing and import-difference formats (inside one of Person B's folders) |
| `team/contracts/pages-and-photos.md` | A | A's components and functions that B calls, and the photo and activation functions (inside one of Person B's folders) |
| `team/contracts/shopify-copy.md` | A | Shapes of the Shopify-copy files and the loader functions (inside one of Person B's folders) |
| `team/evidence/A/` | A | A's evidence files, one per work package |
| `tests/e2e/pages/` | A | Page end-to-end tests (inside one of Person B's folders) |
| `tests/integration/activate-brand.int.test.ts` | A | Activation service tests (inside one of Person B's folders) |
| `tests/integration/catalogue-photos.int.test.ts` | A | Photo table tests (inside one of Person B's folders) |
| `tests/integration/fx.int.test.ts` | A | Exchange-rate job tests (inside one of Person B's folders) |
| `tests/integration/load-brands.int.test.ts` | A | Brand loader tests (inside one of Person B's folders) |
| `tests/integration/refresh-timing.int.test.ts` | A | Refresh-timing tests (inside one of Person B's folders) |
| `tests/unit/activation/` | A | Activation planner tests (inside one of Person B's folders) |
| `tests/unit/admin/` | A | Admin screen tests (A's screens) (inside one of Person B's folders) |
| `tests/unit/evidence/` | A | Under-retail evidence tests (inside one of Person B's folders) |
| `tests/unit/importer-alerts/` | A | Importer alert tests (inside one of Person B's folders) |
| `tests/unit/money/` | A | Currency, switcher and exchange-rate tests (inside one of Person B's folders) |
| `tests/unit/pages/` | A | Page and component tests (inside one of Person B's folders) |
| `tests/unit/photos/` | A | Photo service tests (inside one of Person B's folders) |
| `tests/unit/rules/image-link.test.ts` | A | Photo link rule tests (inside one of Person B's folders) |
| `tests/unit/seo/` | A | Search-engine metadata tests (inside one of Person B's folders) |
| `tests/unit/shopify/` | A | Shopify redirect script tests (inside one of Person B's folders) |
| `tests/unit/starter-page.test.ts` | A | Task 7's starter-page test; Person A replaces it with the real home page tests (inside one of Person B's folders) |
| `tests/unit/styles.test.ts` | A | CSS rules test (inside one of Person B's folders) |
| `tests/vectors/image-link.json` | A | Shared examples; TypeScript and Python tests both read them (inside one of Person B's folders) |
| `.env.example` | shared | append-only: Each person adds only a block of their own. Nobody edits the other's block. Names only, never values; the owner's names sit under '# --- Owner ---', each person's under '# --- A ---' or '# --- B ---' |
| `package.json` | shared | dependency PRs: Only a tiny pull request that changes nothing else may touch it; the other person reviews it the same day. Dependencies and scripts; the title of the pull request is deps: add `<library>` for `<package id>` |
| `pnpm-lock.yaml` | shared | generated: Never edited by hand. If two branches changed it, take either side and regenerate. Made by pnpm install; in a conflict take either side and run pnpm install again |
| `pnpm-workspace.yaml` | shared | dependency PRs: Only a tiny pull request that changes nothing else may touch it; the other person reviews it the same day. pnpm settings. Every change needs the owner's yes and arrives alone, in its own tiny pull request; a line that lets a library run an install script comes before the pull request that adds the library |
| `src/app/(payload)/admin/importMap.js` | shared | generated: Never edited by hand. If two branches changed it, take either side and regenerate. Regenerate with pnpm generate:importmap |
| `src/payload-types.ts` | shared | generated: Never edited by hand. If two branches changed it, take either side and regenerate. Regenerate with pnpm generate:types; the pull request that merges second regenerates it and commits it in a separate commit of the same pull request |
