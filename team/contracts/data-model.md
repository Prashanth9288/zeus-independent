# Data model contract (tables and field names)

Writer: Person B. Reader: Person A (importers, loaders, pages, photos). A change arrives only by a pull request from
Person B that Person A reviews (guide section 6). The names below are exactly the names in plan v2 Task 8 ("Produces
these collections and fields"); `tests/integration/catalogue-access.int.test.ts` pins them.

## Tables (B-1.3)

| Slug | Fields |
|---|---|
| `brands` | `handle` (unique), `sourceHandle` (unique), `name`, `country`, `origin`, `founded`, `founders`, `ownership`, `tier`, `story`, `whyCollectible`, `productionNote`, `website`, `instagramHandle`, `inStoreCollectionId`, `status` (`draft`, `active`, `archived`; default `draft`), `everActive` (default false), `shopifyVisibility` (`live`, `hidden`, `unknown`), `shopifySource` (`metaobject`, `theme_file`), `adsExcluded`* (default true), `underRetail`* (default false), `underRetailEvidence`* (group: `retailerName`, `url`, `checkedOn`, `verified`), `excluded`* (default false), `dataSourceNote`, `seoTitle`, `seoDescription` |
| `watch-collections` | `brand` (to `brands`), `name`, `handle` (unique: the brand's `sourceHandle`, or its `handle` if made by hand, a hyphen, then the name as a slug) |
| `watches` | `handle` (unique), `sourceHandle` (unique), `brand` (to `brands`), `watchCollection` (to `watch-collections`), `title`, `subtitle`, `reference`, `modelKey`, `editionType` (`regular`, `limited`, `unique`, `discontinued`, `unknown`), `productionStatus` (`in_production`, `discontinued`, `unique_or_commission`, `not_confirmed`), `audience` (`men`, `ladies`, `unisex`, `unspecified`), `lastChecked`; specs `caseMaterial`, `caseDiameterMm`, `caseDiameterText`, `caseText`, `thicknessMm`, `dialColour`, `strap`, `movement`, `calibre`, `powerReserveH`, `waterResistanceM`, `complications`, `limitedTo`, `yearIntroduced`, `yearDiscontinued`, `yearText`, `description`; retail and source `retailPriceUsd`, `retailPriceOriginal`, `retailCurrency`, `retailPriceAsOfText`, `retailSourceUrl`, `sourceUrl`, `importedAt`, `importRunId`, `importHash`; state `status` (default `draft`), `everActive` (default false), `shopifyVisibility`, `shopifySource`, `holdReasons` (text, many), `nextMarketRefresh`, `nextRetailRefresh`, `noDataUntil`; `percentClaim`* (group: `percent`, `reference`, `mrp`, `comparedPrice`, `currency`, `mrpUrl`, `comparedUrl`, `checkedOn`, `verified`) |
| `redirects` | `kind` (`brand`, `watch`), `from`, `to`; one row per `kind` and `from` (unique together) |
| `images` | Person A's table (A-1.3 stand-in, A-1.7): `watch`, `brand`, `url`, `position`, `alt`, `credit`, `sourceUrl`, `permission`, `fillFrame` |

\* Owner-only: everyone who may read the table sees the field; only the owner sets it. For anyone else (editor, the
importer) the value is dropped and the safe default stays. The import never writes `percentClaim`.

There is no field for a selling price. `sourceHandle` is the record's Shopify handle: the import sets it once and
finds records by it, so a rename never creates a duplicate.

## Extract of loaded rows (B-1.12, contract C1)

The read-only copy of the loaded rows that Person B hands to Person A through the `from-B` folder (guide section 3.2),
with its SHA-256 list: for the spot check (A-1.15), the 301 list (A-3.3) and the page tests (A-2.12, B-2.10). Made by
`pnpm tsx scripts/extract-loaded-rows.ts` (not `pnpm payload run`, which drops the script's arguments; it is refused), which
`tests/unit/extract-loaded-rows.test.ts` pins to this table: a field is added or removed only by a pull request from
Person B that changes the script, its test and this table together.

| File | Fields, in this order (one JSON object a line, every field on every line, `null` or `[]` when empty) |
|---|---|
| `brands.jsonl` | `handle`, `sourceHandle`, `name`, `status`, `shopifyVisibility` |
| `watches.jsonl` | `handle`, `sourceHandle`, `brand`, `title`, `reference`, `watchCollection`, `caseMaterial`, `caseDiameterMm`, `caseDiameterText`, `caseText`, `thicknessMm`, `dialColour`, `strap`, `movement`, `calibre`, `powerReserveH`, `waterResistanceM`, `complications`, `limitedTo`, `yearIntroduced`, `yearDiscontinued`, `yearText`, `description`, `sourceUrl`, `status`, `shopifyVisibility`, `holdReasons`, `subtitle`, `editionType`, `productionStatus`, `audience`, `lastChecked`, `shopifySource`, `retailPriceUsd`, `retailPriceOriginal`, `retailCurrency`, `retailPriceAsOfText`, `retailSourceUrl` |
| `images.jsonl` | `watch`, `url`, `position`, `alt`, `credit`, `sourceUrl`, `permission` |
| `market-notes.jsonl` | `watch`, `lowUsd`, `highUsd`, `date`, `basis`, `sources` |

- **Names:** the field names of the tables above. A watch names its `brand` by the brand's `handle` and its
  `watchCollection` by the collection's `name`; a photo or an estimate names its `watch` by the watch's `handle`. No row
  carries a database id. Numbers are JSON numbers; `lastChecked` and `date` are ISO date-times (`2026-12-07T00:00:00.000Z`);
  `holdReasons` and `sources` are lists of text.
- **Why these fields:** the guide's list (handle, sourceHandle, brand, name, reference, collection, specs, the estimate
  with its sources and date, status, shopifyVisibility, holdReasons, the source link, the photo links and credits and the
  photo permission state). On 27 Dec 2026 the owner added the watch fields `subtitle`, `editionType`, `productionStatus`,
  `audience`, `lastChecked`, `shopifySource` and the five retail fields (the brand's list price with its source link,
  not a selling price), because Person A's merged spot check (`zi_importers/migrate/spot_check.py`, which compares the
  loader's fields) and 301 list (`src/server/shopify/redirects.ts`, which reads `shopifySource`) read them, and the photo
  `position` and `alt`.
- **Never in it:** users, password hashes, API keys, any `.env` value, the import bookkeeping (`importHash`,
  `importRunId`, `importedAt`), `modelKey`, the refresh dates, `everActive` and the owner-only fields (`tier`,
  `underRetail`, `percentClaim` and the rest). There is no selling price to leave out: no table has one.
- **Files:** a new folder `data/extract/<name>/` (git-ignored; an existing folder is never written into) holding the four
  files and `sha256.txt` (`<sha-256>  <file name>`, one line a file). The receiver checks `sha256.txt` before using
  anything. The script reads only, inside one `READ ONLY` transaction on a read-only session; on the real database it is
  a real-database step (AP-6), run by Person B with the owner present, after the second `--apply` of B-1.12 and again
  after B-3.6.

## Evidence and pipeline tables (B-1.5)

| Slug | Fields |
|---|---|
| `market-notes` | `watch`, `lowUsd`, `highUsd`, `date`, `basis` (`brand_list_price`, `auction_results`, `dealer_listings`, `mixed`), `sources` (text, many: every entry a web link), `dataPoints`, `position` (`above`, `around`, `below`), `scope` (`reference`, `model`) |
| `value-history` | `watch`, `year`, `usd`, `source` (a web link) |
| `facts` | `brand`, `watch`, `statement`, `sourceUrl` (a web link), `verified` (default false; only a person, the owner or an editor, ticks it: the importer's facts stay unverified) |
| `price-points` | staff only: `watch`, `kind` (`auction`, `dealer_listing`, `brand_list_price`), `amountUsd`, `date`, `sourceUrl` (a web link) |
| `fx-rates` | `currency`, `date`, `perUsd`, `source` |
| `sources` | `name` (unique), `url`, `robotsNote`, `dailyLimit` |
| `import-runs` | `brand`, `source` (to `sources`), `startedAt`, `finishedAt`, `status`, `diff` (JSON); plus the import preview (a display-only field, contract C8) |
| `leads` | personal data: `type` (`enquiry`, `sell`, `quote`), `code`, `watch`, `brand`, `page`, `country`, `currency`, `utmSource`, `name`, `contact`, `whatsapp`, `email`, `consentAt`, `consentWording`, `assignedTo` (to `users`); `name`, `contact`, `whatsapp` and `email` are personal (the audit log keeps only that they changed) |

**Import-run status (contract C10 repeats these):** exactly `running`, `blocked`, `failed`, `pending_approval`,
`approved`, `applied`, `rejected`. A run whose difference is empty goes straight to `applied`. A brand 'needs owner
data' exactly when its latest run is `blocked`; Brands has no field for it. `rejected` (issue 151): a person said no.
Only the owner or an editor sets it, only on a run that is `pending_approval`; the run then stays rejected.

**Evidence rules (R6, R11, D6):** a market note is checked as a whole (the stored note with the edit applied) on
create and every edit: it needs a web-link source, a date not in the future and an amount above zero, low not above
high. `value-history.source`, `facts.sourceUrl` and `price-points.sourceUrl` must be web links on create and every
edit. A date reads back as the day that was typed. Send dates as the calendar day, `YYYY-MM-DD` (no time, no offset):
a time with an offset is stored as an instant and can read back as the day before.

| Table | Read | Create and edit | Delete |
|---|---|---|---|
| `market-notes`, `value-history`, `facts`, `price-points` | owner, editor, sales, the importer | owner, editor, the importer | owner, editor, the importer |
| `import-runs` | owner, editor, sales, the importer | owner, editor, the importer | nobody |
| `fx-rates` | owner, editor, sales, the importer | owner, the importer | nobody |
| `sources` | owner, editor, sales, the importer | owner, editor | owner, editor |
| `leads` | owner, sales | owner, sales | owner only |
| `alert-contacts` (B-6.6) | owner, sales | nobody (only the save-and-alert code) | owner only |

Nobody signed in reads any of them through the API. Document locking stays on for all of them.

## Who may do what

| Table | Read | Create and edit | Delete |
|---|---|---|---|
| `brands`, `watches` | owner, editor, sales, the importer | owner, editor, the importer | nobody (archive instead) |
| `watch-collections` | owner, editor, sales, the importer | owner, editor, the importer | owner, editor, the importer |
| `redirects` | owner, editor, sales, the importer | the owner (the handle lock writes rows itself, B-1.6) | the owner |

Nobody signed in reads any of them through the API; the public pages read through `src/server/queries/` (B-2.3).

Brands and watches cannot be duplicated (`disableDuplicate: true`): a copy would carry the owner's evidence groups.

## Users and roles (ADM-7, B-2.5)

One table for people, `users` (`src/collections/Users.ts`). Its fields beyond Payload's own:

| Field | What it holds | Who may set it |
|---|---|---|
| `role` | `owner`, `editor`, `sales` or `system`; required | the owner only |
| `apiKey` | only the `system` account (the importer) may have one; at least 32 characters; never shown back | the owner only |
| `twoFactorEnabled` | whether the person finished two-factor set-up | nobody through the API or the admin form; only the two-factor screens change it |
| `twoFactorSecret`, `twoFactorPendingSecret`, `twoFactorLastStep`, `twoFactorRecoveryCodes` | hidden: the encrypted key, the key still being set up, the step of the last accepted code (so a code cannot be used twice), the recovery-code hashes | nobody through the API; only `src/auth/two-factor/` writes them |

What each role may do is the one table in `src/access/roles.ts`. Anything not listed there is refused, including a
missing or misspelled role.

| Role | Actions |
|---|---|
| `owner` | all eight: `catalogue:read`, `catalogue:write`, `brand-flags:write`, `users:manage`, `lead:lookup`, `admin:login`, `rates:write`, `sources:write` |
| `editor` | `catalogue:read`, `catalogue:write`, `admin:login`, `sources:write` |
| `sales` | `catalogue:read`, `lead:lookup`, `admin:login` |
| `system` (the importer) | `catalogue:read`, `catalogue:write`, `rates:write`; never signs in as a person and never changes flags |

There must always be at least one owner. Only the owner creates, deletes or unlocks a person, or changes a role or an
API key. Everyone else edits only their own account, never their role. Whether two-factor is required at sign-in is the
owner's switch `ZI_TWO_FACTOR=on`.

## Brand policy lists (contract C3)

`src/domain/rules/brand-policy.json` is the one file that holds the owner's brand lists. The TypeScript rules
(`src/domain/rules/brand-policy.ts`) and the Python importers both read it, so they cannot disagree. Every list holds
brand handles.

| Key | Rule | Effect |
|---|---|---|
| `excluded`, `notZiBrand` | R5, R3 | never imported and never shown (`isBlockedBrand`) |
| `neverUnderRetail` | model guard, AP-7 | the brand can never carry the "under retail" flag (`canBeUnderRetail`) |
| `neverAdvertised` | R2, R3 | `adsExcluded` is always true (`resolveAdsExcluded`) |
| `noStockLink` | R3 | `inStoreCollectionId` is refused: no link to a stock collection (`mayHaveStockLink`) |

A brand that is in any list, or in the wording-pending list in `brand-policy.ts` (`chopard`, `franck-muller`: AP-7,
sold in India outside Ethos, no "under retail" wording until the owner words it), is a policy handle
(`isPolicyHandle`): it is never renamed, because a rename would slip past the rule. The wording-pending list stays in
the `.ts` file, not in the JSON file, because contract C3 lets B-1.2 add only `noStockLink` to the JSON file.

## Save-time rules for brands and watches (B-1.6)

The rules are the pure functions in `src/domain/rules/`; the hooks (`src/hooks/enforce-brand-rules.ts`,
`enforce-watch-rules.ts`, `handle-lock.ts`) apply them on every save and refuse with the rule's message (HTTP 400, or
403 for "only the owner can make this live"). Importers and pages can rely on these:

- **Going live:** only the owner makes a brand or watch `active` (on create or update). Every save that leaves a watch
  active needs `missingForActivation` to be empty: a name or reference, a brand that is active and not excluded, a
  web-link `sourceUrl`, and no `holdReasons`. A brand is never saved active while excluded or on a blocked list. A
  blocked brand (R5) is never created and no brand is renamed to a blocked handle; one loaded before it was blocked
  can still be saved offline (archived, draft or excluded). The watch's brand is read again after the watch is
  written, so a save that overlaps the brand going offline is undone rather than leaving the watch live.
- **Price-quote hold (contract C5):** the hold reason a loader writes when a description quotes a price nobody has
  checked is exactly `description quotes a price not yet checked` (the constant `PRICE_QUOTE_HOLD` in
  `src/domain/rules/activation.ts`). Any hold keeps a watch from going live.
- **Exclusion and status:** switching `excluded` on archives the brand and its active watches. Every save that
  leaves a brand not active sends any active watch of it to draft (archived when the brand is excluded). Those
  cascade saves skip the content checks (they only take watches offline); if one still fails, the brand save fails
  with the watch ids, so nothing is left live behind a brand going away.
- **Badge and percentage (D7):** every save that leaves a badge on needs `badgeProblems` to be empty (the brand's
  handle and country are inputs, AP-7); a percentage switched on or changed while on needs `percentClaimProblems`. A watch's percentage goes off (`verified: false`)
  when its `reference` or `brand` changes, and when its brand's badge goes off.
- **Ads and stock link (R2, R3):** `adsExcluded` is always `resolveAdsExcluded(handle, value)`, so Patek Philippe,
  Audemars Piguet and Rolex stay out of ads. `inStoreCollectionId` is refused where `mayHaveStockLink` is false.
- **Retail price (R11):** `retailPriceUsd` or `retailPriceOriginal` needs a web-link `retailSourceUrl`.
- **"Has been live" and handles (D11):** the save sets `everActive` (true once active; nobody sets or clears it). A
  handle locked by `isHandleLocked` changes only by the owner, and the old handle then redirects (`redirects` rows,
  one hop, decided by `redirectChanges`, written after the record itself, so a save that fails leaves no row). A brand a policy rule is keyed on (`isPolicyHandle`) never changes handle.
  A handle another record's redirect still points from is refused; a record may take back its own old handle.
- **What the importer records:** `sourceHandle`, `shopifyVisibility`, `shopifySource`, `holdReasons` and a brand's
  `tier` are set when the owner or the importer account creates the record. Afterwards, on a **brand**, the importer
  account may fill `sourceHandle`, `shopifyVisibility` or `shopifySource` only while that field's stored value is still
  empty and the brand has never been active (`everActive` false), and `sourceHandle` only with the brand's own `handle`
  (so the brand loader needs no `overrideAccess`; a different Shopify handle waits for the owner). On a watch, and for
  `holdReasons` and `tier`, only the owner changes them afterwards. The owner may always change them; an editor never
  sets them. Anyone else's value is dropped, without an error. `everActive`, `sourceHandle`, `shopifyVisibility` and
  `shopifySource` are read-only in the admin.

## Audit log (B-1.7, PRD ADM-6)

| Slug | Fields |
|---|---|
| `audit-events` | `entity` (the table's slug), `entityId` (the record's id, as text), `action` (`create`, `update`, `delete`), `userEmail` (empty for a script with no signed-in person), `changes` (JSON: `{ field: { from, to } }`); when is `createdAt` |

- **Every editable table is audited, Person A's included**, by a plugin (`src/hooks/audit.ts`, registered in
  `src/plugins/index.ts`): no collection file adds or edits audit hooks, and a new table in `registry-a.ts` or
  `registry-b.ts` is audited without any change here. Not audited: `audit-events` itself and Payload's own
  `payload-*` tables.
- **What a row holds:** only the fields that changed (`diffDocs`), never `id`, `createdAt` or `updatedAt`. A linked
  record is compared and stored by its id. A create lists each field as `{ from: null, to: value }`, a delete as
  `{ from: value, to: null }`. A save that changes nothing writes no row. `password`, `hash`, `salt`, `apiKey`,
  `apiKeyIndex`, `resetPasswordToken` and `sessions` are only ever `[hidden]`.
- **Same transaction:** the row is written in the save's own request, so a save that fails leaves no row, and a row
  that cannot be written fails the save.
- **Who:** only the hook writes. Through the API or the admin nobody, not even the owner, creates, edits or deletes a
  row. Only the owner reads the log (a change to a lead holds personal data).

## Link checks (B-5.4, PRD ADM-8)

| Slug | Fields |
|---|---|
| `link-checks` | `url` (unique), `kind` (`photo`, `source`), `state` (`ok`, `broken`, `blocked`), `status` (the HTTP status; empty when the address was not asked or did not answer), `reason` (a few words when not `ok`), `lastChecked` (date and time) |

- **One row per address**, written only by the daily link check (`src/server/monitoring/link-check.ts`,
  `linkCheckJob`). Through the API or the admin nobody creates, edits or deletes a row; staff who may read the
  catalogue read it. The stale-data report (`/admin/stale-data`) shows every row that is not `ok`. A run removes the
  rows of addresses the catalogue no longer holds. Audited like every table: each run adds one audit row per address
  it saves (held for the owner: B-5.4 evidence, ruling 3).
- **Which addresses:** every photo the pages may show (`images.url`, a taken-down photo left out) and every source
  link of `market-notes.sources`, `facts.sourceUrl`, `price-points.sourceUrl`, `value-history.source` and
  `watches.retailSourceUrl`.
- **`blocked`** means the site said no (its robots.txt, 401, 403, 429 or a human check), or its robots.txt could not
  be read; after a refusal the run asks nothing more of that site. A blocked address is not asked again the same day. **`broken`** means it answered with another error, did
  not answer, or is not an address the check may ask (a photo off this shop's Shopify Files, words, a private host).
- Its own migration (`20261224_063810_link_checks`) was applied to the real database on 27 Dec 2026
  (`team/evidence/B/2026-12-27_AP-6_render-migrations.md`).

## Market lookups (B-5.2, PRD PIPE-4)

| Slug | Fields |
|---|---|
| `lookup-log` | `date` (the run's day), `watch` (to `watches`), `brandHandle`, `reference`, `modelKey`, `scope` (`reference`, `model`), `outcome` (the rules engine's outcome: `range`, `retail_only`, `no_data`, `mixed_variants`, `single_listing_no_retail`, `retail_without_source`, `retail_without_date`, `no_reference`; or `blocked`), `listingsFound`, `listingsMatched`, `listingsUsed`, `noteWritten`, `dropped` (JSON: `[{ url, reason }]`), `nextLookupOn`, `reason` (why a run was blocked) |

- **One row per lookup**, "no data" included, and one `blocked` row where the collector met a human check and
  stopped. Written only by the market job (`src/server/market/`); through the API or the admin nobody creates, edits
  or deletes a row; staff who may read the catalogue read it.
- **The daily queue** (`planToday`): about 40 live watches a day (`DAILY_QUOTA`), the most enquiry clicks in the
  last 30 days first (`leads`, type `enquiry`), then the longest overdue, then by handle. A watch is due when it was
  never looked up or its `nextMarketRefresh` or `nextRetailRefresh` day has come; it waits while `noDataUntil` is
  after today (a watch whose last lookup found no data is due on that day). Not queued: a watch already looked up
  today; every watch of a brand that is exhausted (two runs in a row with no new note: skipped for the next 7 days;
  since the queue takes none of its watches meanwhile, in practice the skip simply runs out, and only a lookup made
  some other way that adds a note would end it sooner); everything, for the rest of the day, after a `blocked` row.
  A second run the same day gets only what is left of the day's 40. A watch needs a `reference`, or a `modelKey`
  for a model-code brand (`f-p-journe`).
- **After a lookup** (`nextDates`): a dealer range sets `nextMarketRefresh` 30 days on and clears `nextRetailRefresh`
  and `noDataUntil`; a retail note sets `nextRetailRefresh` 60 days on and clears the other two; no data sets only
  `noDataUntil` (30 days on) and keeps the old note; any other outcome writes nothing and sets `nextMarketRefresh` 30
  days on. Each new note is a new `market-notes` row with its sources (the page shows the latest). The note, the
  watch's new days and the log row are saved in one transaction: all or nothing.
- **The two routes** (POST only; the system account's API key, header `Authorization: users API-Key <key>`; anyone
  else 403; answers are `no-store`):
  - `/api/market/queue` answers `{ ok, date, blocked, exhausted: [brand handles], items: [{ watchId, watch, brand,
    reference, modelKey, due }] }`. `watch` is the watch's handle; `due` is `new` (never looked up), `market` (the
    market refresh day, or the end of a no-data wait, has come) or `retail` (the retail refresh day has come).
  - `/api/market/results` takes `{ date, lines: [{ watch, listings: [...] }], blocked?: { watch, reason } | null }`
    (JSON, at most 1 MB, at most 40 lines, 200 listings a line, prices up to 100 million dollars, no other fields).
    `date` is the `date` the queue answered; it must be today or yesterday (UTC), so a run planned just before
    midnight still counts for its own day. It answers `{ ok, date, looked, notes, nothingWritten, ignored: [handles],
    failed: [handles], blocked }`. A line is used when its watch is due that day, up to what is left of the day's
    40, so sending the same results twice changes nothing and clicks that arrive meanwhile drop no line. A line
    whose save fails is named in `failed`, nothing of it is kept, it is taken again, and the lines after it are
    still written. A `blocked` line is logged at the live watch it names, due or not, and must not also have a line.
    A malformed body is refused whole (400), never half-read. Rejected links are kept in `dropped` cut to 300
    characters.
- **Proposed collector result format (for Person A, A-5.2; agree before the collector writes it):** one line per
  queue item looked up, in queue order: `{ "watch": "<handle from the queue>", "listings": [ { "reference":
  "<listing's reference or null>", "modelKey": "<the watch's modelKey or null>", "priceUsd": <number, already in
  USD>, "shownRetailUsd": <number or null>, "url": "<the listing's own https page>", "seenOn": "<YYYY-MM-DD or null>" } ] }`.
  An empty `listings` list means the collector found no Direct Matches (it is logged as no data). At the first
  human check the collector stops (exit code 3) and the job sends `blocked: { "watch": "<the handle it stopped at>",
  "reason": "<a few words>" }` with the lines done before it.
- **Settings the owner may change (AP-34):** `DAILY_QUOTA` 40, `POPULAR_WINDOW_DAYS` 30, `MARKET_REFRESH_DAYS` 30
  (no document gives a number; a ruling), `RETAIL_REFRESH_DAYS` 60 (R7), `EXHAUSTED_AFTER_EMPTY_RUNS` 2,
  `EXHAUSTED_SKIP_DAYS` 7, all in `src/server/market/schedule.ts`. The day is the UTC calendar day.
- **Not yet:** the daily workflow `.github/workflows/market-daily.yml` (AP-34, AP-14), its row in `ops/schedules.md`
  (B-3.3). The migration `20261224_120029_lookup_log` was applied to the real database on 27 Dec 2026 (same evidence
  as above).

## Saved watches and alerts (B-6.6, PRD PUB-15)

| Slug | Fields |
|---|---|
| `alert-contacts` | `email` (personal), `emailKey` (the address without its +tag, for Gmail without its dots; never readable), `watch` (to `watches`), `tokenNonce` and `tokenHash` (the link values; never readable through the API), `consentAt` (the server's time), `consentWording` (the wording version the visitor saw), `confirmedAt` (empty until the confirmation link is clicked), `lastLowUsd` and `lastHighUsd` (the range last told about, or confirmed against), `lastAlertAt` |

- **One row per email and watch** (a unique index on the pair): a repeat request stores nothing and sends nothing.
  Written only by the save-and-alert code (`src/server/alerts/`); through the API nobody creates or edits a row; the
  owner and sales read it; only the owner deletes one by hand. The audit log records only that `email` or a link
  value changed, never the value.
- **The form and its route** (`POST /api/save-alert`, closed with 404 until `ZI_SAVE_ALERTS=on`, AP-40): exactly
  `{ email, consent: true, watch }` (the watch's handle; a live watch only). It refuses a post without consent, any
  other field, a body over 1 KB, another website, and a flood (3 stored requests per visitor in 10 minutes, 60 for
  everybody in an hour, 20 posts of any kind per visitor in 10 minutes, and 3 confirmation emails a day per address
  counted by `emailKey`, over all watches). A new row is only a request: one email with a confirmation link and an
  unsubscribe link goes out after the answer, and nothing more until the link is clicked. The answer (201) is the same
  for a new, a known and an over-the-limit address, and when the email fails (its request is then removed). A watch
  counts as live only with a live brand.
- **The links** (`/api/save-alert/confirm?token=...` and `/api/save-alert/unsubscribe?token=...`, on the public address
  `ZI_PUBLIC_URL`): opening one shows a page with a button; the button does the work (mail scanners open links by
  themselves). The token is HMAC-SHA256 of `tokenNonce` with `PAYLOAD_SECRET` (43 characters of base64url); the row
  keeps only its SHA-256 (`tokenHash`). Changing `PAYLOAD_SECRET` makes every link already sent stop working.
  Confirming records the newest note's range, so the first alert is for the next change; a confirmation link older
  than 7 days answers 410. Unsubscribing deletes the row at once and works even while the feature is off; a link that
  matches no row says so. Link clicks are limited per link (10 in 10 minutes) and per connection (300). The daily
  check stores a new `tokenHash` before sending when `PAYLOAD_SECRET` has changed, so new links always work.
- **The daily alert check** (`src/server/alerts/sweep.ts`, a dry run unless `--apply`, at most 200 emails a run by
  default, `ZI_ALERT_SWEEP_MAX` up to 1000): a confirmed contact whose watch is live gets one email when the watch's
  newest note (latest `date`, then latest made) has a range other than `lastLowUsd`/`lastHighUsd`; a first range
  counts, no note does not. The email names the watch, links to its page and to unsubscribe, and shows no figure. An
  email not sent is counted and tried again next run while the run goes on; 3 in a row stop the run. Counts only in
  the log.
- **Retention** (`src/server/alerts/retention.ts`, AP-25): a row older than `ZI_ALERT_RETENTION_DAYS` (30 to 3650) is
  deleted, and a request never confirmed after 7 days; a dry run unless `--apply`, at most 50 a run by default
  (`ZI_ALERT_RETENTION_MAX` up to 200), counts only in the log, off until `ZI_ALERT_RETENTION=on`.
- **Not yet:** the approved consent wording (AP-25, AP-40; the text is a marked placeholder, version `placeholder-v0`),
  the retention period and both schedule rows in `ops/schedules.md` (B-3.3). The migration
  `20261226_065340_alert_contacts` was applied to the real database on 29 Dec 2026
  (`team/evidence/B/2026-12-29_AP-6_alert-contacts-migration.md`).

## Migrations and the schema freeze (B-1.9)

The first migration, `src/migrations/20261216_161516_initial.ts`, builds every table above (and Person A's
`images`). From now on the tables change only through a new migration that Person B makes from the merged phase
branch (guide 4.5): a field or table change in either registry goes in with its migration in the same pull request,
and Person A asks for one with an issue `[for B] ...`. A migration is never edited or deleted. A development database
gets its tables with `pnpm payload migrate` (never `migrate:fresh` or `migrate:reset`); the app never creates them
itself.

Seven migrations exist. Six are on the real (Render) database (27 and 29 Dec 2026; `ops/production.md` lists them).
`20261229_100000_import_run_rejected` (B-5.6, the value `rejected` of an import run's status) is not: the owner decided on
29 Dec 2026 that it goes with the next real load, after a backup, a dry run and a separate yes on that day.

## Document locking (settles the go-live question about lock records)

Payload's document locking stays on; no table sets `lockDocuments: false`. While one user has a record open, a save
by another user, in the admin or through the API, is refused as locked.

- `brands`: locking on.
- `watch-collections`: locking on.
- `watches`: locking on.
- `redirects`: locking on.
- `images` (Person A's table): locking on (A-1.3 and A-1.7 do not turn it off).

## Lists that payload.config.ts reads (B-1.3)

Nobody edits the `collections`, `plugins` or screens arrays in `src/payload.config.ts` again. Each person edits only
their own list:

| File | Owner | Export | Holds |
|---|---|---|---|
| `src/collections/registry-a.ts` | A | `collectionsA: CollectionConfig[]` | Person A's collections (Images, ...) |
| `src/collections/registry-b.ts` | B | `collectionsB: CollectionConfig[]` | Users, Brands, WatchCollections, Watches, Redirects, ... |
| `src/collections/index.ts` | B | `collections` | both lists joined |
| `src/admin-screens-a.ts` | A | `adminScreensA: readonly AdminScreenA[]`, each `{ name, path, component }` (A-1.3, pages-and-photos.md) | Person A's custom admin screens (empty at first); `admin-screens.ts` keys them by `name` |
| `src/admin-screens-b.ts` | B | `adminScreensB: Record<string, AdminViewConfig>` | Person B's custom admin screens |
| `src/admin-screens.ts` | B | `adminScreens` | both joined; a name in both lists stops the app |
| `src/plugins/index.ts` | B | `plugins: Plugin[]` | B-1.7 (audit log), B-2.3 (cache purge) and the admin menu (B-1.3 follow-up) add to it |

**Every custom admin screen checks who is signed in.** Payload does not send a signed-out visitor to the login page on
a custom screen, so each screen's component calls `requireScreen(` (the helper arrives with the first screen, B-2.12)
and refuses anyone without the screen's action. `tests/unit/admin-screens.test.ts` fails for a screen in either list
whose component file does not.

**Every custom admin screen has a menu link and stands inside Payload's page** (B-1.3 follow-up, 30 Dec 2026). Payload
gives a custom screen neither. A new screen, in either list, needs three things:

1. `meta: { title }` in its entry: the name in the browser's tab and in the menu. Person A's shape (`{ name, path, component }`)
   has no place for it yet; without it the menu shows the entry's name. Agree the field with Person A's first screen.
2. A line in `MENU` in `src/components/admin/AdminMenu.tsx` with the same action the screen passes to `requireScreen(`.
   `tests/unit/admin-menu.test.tsx` fails if the line is missing or the actions differ. Only `twoFactorSignIn` has none.
3. `<AdminFrame screen={props} access={access} title="...">` around what it draws (`src/components/admin/AdminFrame.tsx`).
   It adds the sidebar, the title and the refusal. The children are drawn only for `allowed`, but the screen still
   checks `access` itself before it reads data.

The menu is added by `src/plugins/admin-menu.ts`, because `payload.config.ts` is frozen. It hides links; it protects
nothing.

The Activate brand button is wired on `brands` by its path only:
`/components/admin/ActivateBrandButton#ActivateBrandButton` (Person A's file, a named export). Since issue #32 it is the first
field of `brands` (`activateBrand`, a ui field that stores nothing), not in the document-controls row.

## Model groups: the `modelKey` format (B-2.13, PRD PUB-6)

- `watches.modelKey` is set **only by a person in the admin**, on a group the proposal report showed. No import, save
  hook or script fills it. `scripts/propose-model-groups.ts` reads the database read-only and writes a report to
  `data/reports/`; it has no `--apply`.
- A group is proposed only where the data proves it: the same brand, the same collection (a collection of that brand)
  and the same model name. The model name is the watch's `title`, compared after Unicode NFC, trimming, collapsing
  spaces and folding case, and nothing else. Every other watch is listed as unresolved with its reason.
- The proposed value is `<watch-collections.handle>--<model name as a slug>`: lower-case letters and digits, accents
  dropped, every other run of characters one `-`. Example: collection `atelier-heritage`, title `Heritage Chronograph`
  gives `atelier-heritage--heritage-chronograph`. Collection handles are unique and start with the brand, so the key is
  unique across brands. A person may still type another value for a group; what matters is that every watch of one
  group carries the same value, and the proposal then counts the group as approved.
- **Market notes (Person A's listing collector, A-5.x).** `src/domain/market-note/rules.ts` compares a listing's
  `modelKey` with the watch's `modelKey` (upper case, punctuation ignored); a listing whose key differs is dropped as
  `model_mismatch`. So a listing must carry the watch's `modelKey` value exactly as stored here, not a dealer's own
  model code. Until the collector's format is agreed with Person A (proposed under "Market lookups (B-5.2)"), groups of
  model-scope brands are approved only after that agreement.
- `getWatchPage` lists as "Other versions of this model" the other **active** watches of the same brand with the same
  `modelKey` (`src/server/queries/read.ts`).
