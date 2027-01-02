# Widgets contract (C7, C8 ImportPreview part, C13, C14)

Only writer: Person B. Person A reads it and asks for a change through an issue. A change goes through a pull
request by Person B that Person A reviews, and is announced in the daily sync. Names and props below never change.
Phase 2 replaces the insides of the stand-ins; in the returned shapes, Phase 2 may only add optional fields (it never
renames or removes one).

First version: B-1.4 (stand-ins), 2026-12-13. Every signature here is pinned by `tests/unit/stubs.test.ts` and
`tests/unit/whatsapp.test.ts`.

## C14: the five analytics event names

`track()` accepts exactly these five names and nothing else; any other name fails `pnpm typecheck`.

| Event | Fired by |
|---|---|
| `zi_view_brand` | Person A's brand page, once per view (A-2.4) |
| `zi_open_watch` | Person B's watch page and detail sheet, once per opening (B-2.6) |
| `zi_enquiry` | Person B's enquiry buttons (B-2.1) |
| `zi_sell` | Person B's sell button (B-2.1) |
| `zi_currency_change` | Person A's currency switcher (A-2.9) |

```ts
// src/lib/analytics.ts
export const ZI_EVENTS = ['zi_view_brand', 'zi_open_watch', 'zi_enquiry', 'zi_sell', 'zi_currency_change'] as const
export type ZiEvent = (typeof ZI_EVENTS)[number]
export type TrackProps = { brand?: string; watch?: string; country?: string; currency?: string }
export function track(event: ZiEvent, props?: TrackProps): void // B-2.1: sends a GA4 event when NEXT_PUBLIC_GA4_MEASUREMENT_ID is a valid ID, else does nothing
```

`track()` is called only from client components or event handlers, never during a server render.

## C7: blocks and functions Person A calls

### WhatsApp links (`src/domain/whatsapp/links.ts`)

```ts
export type LinkWatch = { handle: string; brandName: string; reference: string | null; title: string }
export type EnquiryWatch = LinkWatch & { brandHandle: string } // what the enquiry blocks take
export function enquiryUrl(watch: LinkWatch): string            // code exactly ZI-{handle}
export function sellUrl(watch?: LinkWatch): string              // code exactly ZI-SELL-{handle}, or ZI-SELL
export function quoteUrl(watch: LinkWatch): string              // shares the enquiry code ZI-{handle} (AP-17)
export function takedownUrl(watchHandle: string, sourceUrl: string): string // code ZI-PHOTO-{handle}
```

### Enquiry blocks (`src/features/enquiry/`)

| Component | Props | Stand-in renders |
|---|---|---|
| `EnquiryButtons` | `{ watch: EnquiryWatch }` | "Enquire on WhatsApp" (`enquiryUrl`) and the `QuoteButton` |
| `EnquireButton`, `EnquiryOptions` | `{ watch: EnquiryWatch }` | the two parts of `EnquiryButtons` (the main button; everything beside it), used apart by Person B's watch page only |
| `QuoteButton` | `{ watch: EnquiryWatch }` | "Get a quote" (`quoteUrl`) |
| `SellButton` | `{ watch?: EnquiryWatch; brand?: { handle: string; name: string } }` | "Sell or trade your timepiece" (`sellUrl`); the brand page's Sell block passes only `brand` (code ZI-SELL) |

A `WatchCard` from `getBrandPage` and the `watch` of a `WatchPage` (`WatchDetailData`) already have the five
`EnquiryWatch` fields, so either can be passed as `watch` (pinned by `tests/unit/stubs.test.ts`).

**B-2.1 (15 Dec 2026).** The three blocks stay server components; the only client component is
`EnquiryLink` (`src/features/enquiry/EnquiryLink.tsx`), which receives text values only (the link, the event and two
handles), so no watch record reaches the page's client data. A click or a middle-click fires `zi_enquiry` (Enquire,
Get a quote) or `zi_sell` (Sell) once through `track()`, with `brand` = the brand handle, `watch` = the watch handle
and `currency` from `clickContext()` in `src/features/enquiry/context.ts`. `track()` sends a GA4 event only when
`NEXT_PUBLIC_GA4_MEASUREMENT_ID` holds a `G-...` ID; the page that loads gtag.js (Person A's layout) reads the same
name.

Country, currency and page are NOT props. Currency: `clickContext()` returns `currentCurrency()` from
`@/features/currency-switcher` (A-2.9, contract C15): the visitor's chosen currency, `USD` until they choose another
and always on the server (27 Dec 2026).
Country: not guessed in the browser (the browser language is not where a visitor is); GA4 adds its own country to
every event, and B-2.2 stores the country and the page from the server request with the stored click.

### Page blocks

| Import from | Component | Props | Rendered by |
|---|---|---|---|
| `@/features/legal` | `PhotoCredit` | `{ credit: string; sourceUrl: string; watchHandle: string }` | Person A's brand cards and Person B's watch page, under every photo (R9) |
| `@/features/legal` | `LegalNotice` | none | Person B's watch page; Person A's brand pages (A-2.4). B-2.8 (PUB-13): the estimate disclaimer, the written-quote line, the duties notice and (29 Dec 2026) the dealer line as real text |
| `@/features/legal` | `LegalFooter` | none | Person A's site layout (`src/app/(frontend)/layout.tsx`), once, asked of Person A by issue. Render it once, inside `<body>` and after `<main>`, so it keeps the `contentinfo` landmark. B-2.8: a `<footer>` with the first three of those lines (not the dealer line: it speaks of "this brand"), then the two trust promises the owner approved word for word on 26 Dec 2026 (AP-17), as a list; counsel reviews them with the rest of `wording.ts` (AP-25) |
| `@/features/legal` | `UnverifiedMarker` | none | Person A's brand pages, after a brand story not checked against a source: `(unverified)` |
| `@/features/legal` | `ESTIMATE_DISCLAIMER`, `WRITTEN_QUOTE_LINE`, `DUTIES_NOTICE`, `DEALER_NOTICE`, `RETAIL_PRICE_LABEL`, `UNDATED_PRICE`, `UNVERIFIED_MARKER`, `MODEL_SCOPE_LABEL`, `TRUST_PROMISES` | strings | B-2.8: every approved sentence, kept only in `src/features/legal/wording.ts` (AP-17, counsel AP-25). Import them; never write them again in another file under `src/` (a unit test checks; the one pinned copy is `MODEL_SCOPE_LABEL` in `src/domain/market-note/rules.ts`, because domain code may not import a feature, and a test keeps it equal). A retail price is shown as `Retail price: <price> (Official brand list price for a new piece, as of <date>)` and then a `source` link when the source is a web link; `date not recorded` replaces `as of <date>` when the date is empty or only spaces |
| `@/features/watch-detail` | `WatchDetail` | `{ page: WatchPage }` (the result of `getWatchPage`) | Person A's watch route, and inside `WatchSheet`. It lays itself out by the width of its own box, not of the screen: two columns from 56rem, one below that. In one column the enquiry button is pinned to the bottom of the nearest scrolling box, so that box must fit the screen (`zi:box-border` on a panel with padding). Inside `.zi-sheet` the breadcrumb is hidden |
| `@/features/watch-detail` | `WatchSheet` (client) | `{ href: string; title: string; onClose?: () => void; children: ReactNode }` | Person A's brand page (A-2.4), with `<WatchDetail>` as children and `href` from `watchPath` (B-2.6). Either from a client component that holds the open state (pass `onClose`: the sheet adds one history entry and removes it on close), or from a server page reached by navigating to the watch address, for example an intercepting route (leave out `onClose`: closing goes back). The button, Escape and Back close it; Tab stays inside it; focus returns on close |
| `@/features/compare` | `Compare`, `MAX_COMPARE` (3) | `{ watches: WatchPage[] }` | Person A's compare route (`src/app/(frontend)/compare/page.tsx`, asked of Person A by issue), with `getCompareWatches(parseComparePicks(searchParams.w))`. B-6.9: a server-rendered table of specs side by side (one column per watch, linked to its page; first photo with `PhotoCredit`; "Not stated" where a watch lacks a spec; a remove link per column). The first three only; more are left out with a note. No price, estimate, market chip or "under retail" line. On the page, the address decides what the browser's choice holds |
| `@/features/compare` | `CompareToggle` (client) | `{ watch: { brandHandle: string; handle: string; title: string } }` (a `WatchCard` fits) | Person A's brand cards; the watch page. B-6.9: a native button with `aria-pressed`; the choice is kept in this browser only (localStorage `zi-compare`, never sent anywhere); a fourth watch is refused and a `role="status"` line says why |
| `@/features/compare` | `CompareTray` (client) | none | Person A's brand page, once. B-6.9: "n of 3 watches chosen", a link to the compare page and a clear button; draws nothing while nothing is chosen |
| `@/features/compare` | `parseComparePicks(value)`, `compareHref(picks)`, `COMPARE_PATH`, type `ComparePick` | `ComparePick = { brandHandle: string; handle: string }` | The compare route. B-6.9 (`src/domain/rules/compare.ts`): the address value is `?w=brand/handle,brand/handle`; parsing keeps valid handles only, each once, reads at most 400 characters and 5 candidates; `COMPARE_PATH` is `/compare`, the value `comparePath()` in `src/lib/seo/paths.ts` returns |
| `@/features/instagram-feed` | `InstagramFeed` | none | Person A's hub and brand pages, below the first view. B-2.7: the server HTML is a heading, the @zeuskickshyd link and reserved space; Instagram's profile embed (`https://www.instagram.com/zeuskickshyd/embed`, sandboxed iframe) loads only when the block comes within 200px of the screen. B-2.4's policy names no `frame-src`, so the embed needs no exception |

### Security headers (`src/lib/security-headers.ts`)

```ts
export type SecurityHeader = { key: string; value: string }
export function isIndexingOn(): boolean        // false; the one switch for indexing (AP-31)
export function securityHeaders(): SecurityHeader[] // B-2.4; called only by Person B's next.config.ts, for every path
```

Since B-2.4 every response carries `X-Robots-Tag: noindex, nofollow` (only while `isIndexingOn()` is false),
`X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy: frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`
and `Referrer-Policy: strict-origin-when-cross-origin`, and no `X-Powered-By`. The policy limits only who may frame
our pages; it names no `frame-src`, so embeds (the Instagram feed) need nothing added.

### Request guard (`src/proxy.ts`, `src/server/security/`)

Since B-2.4 every request passes the guard, which lets the built files (`/_next/static/`, `/_next/image`,
`/favicon.ico`) through. `next.config.ts` sets `skipProxyUrlNormalize`, so the guard sees the query as Shopify
signed it (including `_rsc` on in-site navigation).
In production a page answers only a request that carries a valid Shopify App Proxy signature
(`verifyAppProxySignature(rawQuery, { current, previous }, nowS)` in `src/server/security/app-proxy-signature.ts`,
Shopify's published steps, a 90-second timestamp window); anything else gets 403 with noindex and no caching, and a
missing secret gets 500. `/admin` and `/api` keep their own rules, except that a request that came through the App
Proxy (it carries `path_prefix` or `signature`) to `/admin` or a private `/api` route gets 403; six `/api` routes are public (`PUBLIC_API` in `src/server/security/page-guard.ts`): `/api/enquiry-click`,
`/api/health`, `/api/quote-lead`, `/api/save-alert`, `/api/save-alert/confirm` and `/api/save-alert/unsubscribe`. The
three form routes answer 404 while their switch (`ZI_QUOTE_FORM`, `ZI_SAVE_ALERTS`) is off; the unsubscribe route
always answers, so an address can always be removed. `ZI_PAGE_GUARD=password` (staging) asks for the shared password instead (the browser's
own password box; ten wrong tries a minute from one address or a hundred from all, then a wait); since B-2.9 it
covers `/admin` and the private `/api` routes too, so only the public routes and the built files answer without it. On this computer
it is off only with `ZI_PAGE_GUARD=off`; anything else means the signature. `SHOPIFY_APP_PROXY_SHOP`, when set, pins
the signing store.
Person A's A-3.2 proves it on a live request and builds nothing of its own.

### Page-data functions (`src/server/queries/index.ts`)

Pages read data only through these. **Since B-2.3 they read the database** (`src/server/queries/read.ts`): active
brands and watches only, photos only when rule R9 allows (`isPhotoVisible`: permission `public_credited` or
`cleared`, a credit line and a web-link source), each answer cached under the tags of C13 below. The B-1.4 stand-ins
(made-up brands `sample-atelier` with 30 active references, `sample-maison` with 2, one men's and one unisex, so it has
no Ladies button, and the draft brand
`sample-draft`, which is never returned) moved to `src/server/queries/stand-ins.ts`, which does not import payload.
**In the unit-test project `@/server/queries` resolves to the stand-ins** (`vitest.config.mts`), because unit tests
run without a database: page tests that call these functions keep getting the sample data. The integration tests
and the app get the real queries. All types are exported from `@/server/queries`; their fields are in
`src/server/queries/types.ts`. They follow plan v2 lines 729 to 742 until B-1.3 writes `team/contracts/data-model.md`,
and then that file. In the returned shapes, Phase 2 may only add optional fields.

```ts
export function getHub(): Promise<Hub>
// Hub = { brands: { handle, name, country, tier, referenceCount }[] }, active brands only

export function getBrandPage(handle: string, query?: BrandPageQuery): Promise<BrandPage | null>
// BrandPageQuery = { search?: string; collection?: string; audience?: Audience; production?: ProductionStatus; page?: number }
// BrandPage = { brand: BrandSummary; collections: { handle, name }[]; audiences?: ('ladies' | 'men')[]; items: WatchCard[];
//   total: number; page: number; pageSize: number }
// audiences (AP-17, 26 Dec 2026): the Ladies and Men buttons this brand can fill, in the order of the buttons. Hide a button
//   that is not in the list: the brand has no active watch marked that way. It covers the whole brand, so it stays the same
//   under any search, filter or page. A unisex or unspecified watch counts for neither. Missing means not known: show both.
// The search runs over every reference of the brand, never only the loaded cards; page starts at 1 (a page that is
// not a finite number, such as NaN, gives page 1); null for an unknown or inactive brand.
export const BRAND_PAGE_SIZE = 24 // cards per brand page; BrandPage.pageSize carries the same number

export function getCompareWatches(picks: readonly ComparePick[]): Promise<WatchPage[]>
// B-6.9 (PUB-14): at most three watch pages (MAX_COMPARE), in the order chosen, each loaded with getWatchPage (so
// active watches of active brands only, with its cache tags). A pick that is invalid, repeated or not an active
// watch is skipped and the next one fills its place; [] for no picks. Never more than three.

export function getWatchPage(brandHandle: string, handle: string): Promise<WatchPage | null>
// WatchPage = { brand: BrandSummary; watch: WatchDetailData; photos: Photo[]; otherVersions: WatchCard[];
//   marketNote?: MarketNoteView | null; valueHistory?: ValuePoint[] }   (the last two added by B-2.6, optional)
// WatchCard (brand page items and otherVersions) gains, for A-2.4 (PUB-5), all optional: caseDiameterMm?: number | null,
//   caseDiameterText?: string | null, marketNote?: MarketNoteView | null (the watch's latest note: the estimate is lowUsd
//   to highUsd in US dollars, through Money; the market chip is position and basis). The watch page keeps its note in
//   WatchPage.marketNote only: WatchDetailData has no marketNote. A new market note purges the brand tag too.
// MarketNoteView = { lowUsd, highUsd, date (YYYY-MM-DD), basis, sources: string[], position: 'above'|'around'|'below'|null,
//   scope: 'reference'|'model'|null }: the watch's latest market note by date. ValuePoint = { year, usd }: every stored
//   yearly price, in year order; the value chart draws exactly these. BrandSummary.stockUrl? (B-2.6): our store's page for
//   the brand; shown only where mayHaveStockLink allows and only for an https address on zeuskicks.com; none is filled yet
//   (only the collection's Shopify id is stored, not its address).
// null unless the watch is active and belongs to that active brand.

export function redirectFor(kind: 'brand' | 'watch', from: string): Promise<RedirectRow | null>
// RedirectRow = { kind: 'brand' | 'watch'; from: string; to: string } (contract C11); the not-found page builds the new address.

export function getSitemapEntries(): Promise<SitemapEntries>
// SitemapEntries = { brands: { handle, updatedAt }[]; watches: { brandHandle, handle, updatedAt }[] }, active records only; updatedAt is an ISO date string.
```

`Photo = { url, alt, credit, sourceUrl, position, fillFrame }`; a photo taken down (`removed_on_request`) is never
returned. `Photo.credit` and `Photo.sourceUrl` are the `credit` and `sourceUrl` fields of the `images` table
(`src/collections/Images.ts`, Person A's); if those names ever change, this shape follows them first. `PhotoCredit` links the source only when it
passes `isWebLink` (`src/domain/rules/web-link.ts`); otherwise it shows the credit without a link. `Audience = 'men' | 'ladies' | 'unisex' | 'unspecified'`; `ProductionStatus = 'in_production' |
'discontinued' | 'unique_or_commission' | 'not_confirmed'`; `EditionType = 'regular' | 'limited' | 'unique' |
'discontinued' | 'unknown'`.

### Alerts (`src/server/monitoring/`, B-3.4)

The daily run calls every check listed in `src/server/monitoring/checks.ts`; `sendAlert()` is the one function that
sends. Person A's A-5.7 (Phase 5) exports `importerChecks: Check[]` in this shape from `src/server/importer-alerts/`;
B-5.7 adds the one import line in `checks.ts` that registers it.

```ts
// src/server/monitoring/checks.ts
export type AlertSeverity = 'warning' | 'critical'
export type Alert = { check: string; severity: AlertSeverity; title: string; detail: string }
export type Check = { name: string; run(): Promise<Alert[]> }   // a check returns the alerts it found; it never sends

// src/server/monitoring/notify.ts
export function sendAlert(alert: Alert, notifier?: Notifier, log?: LogSink): Promise<void>
// Always writes one structured log line (with the detail, cleaned), then the notifier's channel; with no notifier,
// the log only. It never throws.
export function alertSender(env: Record<string, string | undefined>, payload: Pick<Payload, 'sendEmail'>, log?: LogSink): (alert: Alert) => Promise<void>
// sendAlert() on the channel the settings name (ZI_ALERTS: the log only while switched off, or email through
// B-2.4's email service). This is what the daily run, runChecks(checks, send) in ./run.ts, is given.
```

`title` is one line (the email subject); `detail` names what was found and never holds a password, a key or a
person's contact details (the email and the log clean both anyway). A check that throws is turned into a `critical`
alert by the daily run, so it is never silent; the error's own text goes only to the log.

### Not yet in the stand-ins

- Under-retail inputs (C15 `underRetailLine`): added by B-2.3 as optional `BrandSummary` fields: `underRetail`
  (the brand's badge switch) and `underRetailVerified` (the owner ticked the evidence, `underRetailEvidence.verified`).
  Missing means off (the stand-ins leave them out).

## C8: the import preview (Person B's part)

| Path | Export | Registered by | Filled in by |
|---|---|---|---|
| `src/components/admin/ImportPreview.tsx` | default export and named `ImportPreview` | B-1.5, on the ImportRuns table, by its file path | B-5.6 |

The path never moves. B-1.5 writes the import preview endpoint next to this row.

**B-1.5 (15 Dec 2026):** registered on `import-runs` as the display-only field `preview`, by the path
`/components/admin/ImportPreview#ImportPreview` (the named export). It shows the run's `diff`; B-5.6 fills it in.

## C13: cache tags and purge

Written by B-2.3. Names in `src/server/queries/cache-tags.ts`; the purge is the plugin `src/plugins/revalidate.ts`.

| Tag | Cached under it |
|---|---|
| `zi:hub` | `getHub()` |
| `zi:sitemap` | `getSitemapEntries()` |
| `zi:redirects` | `redirectFor(kind, from)` |
| `zi:brand:<brandHandle>` | `getBrandPage(brandHandle, query)` (every query and page) and every `getWatchPage(brandHandle, ...)` |
| `zi:watch:<brandHandle>/<handle>` | `getWatchPage(brandHandle, handle)` |

| A save or delete of | Purges |
|---|---|
| a brand | `zi:brand:<handle>` (old and new on a rename), `zi:hub`, `zi:sitemap` |
| a collection | `zi:brand:<its brand>` |
| a watch | `zi:watch:<brand>/<handle>` and `zi:brand:<brand>` (old and new place on a rename or move), `zi:hub`, `zi:sitemap` |
| a photo (a take-down included) | `zi:watch:<brand>/<handle>` and `zi:brand:<brand>` of its watch |
| a market note (B-2.6; A-2.4 cards) | `zi:watch:<brand>/<handle>` of its watch and `zi:brand:<brand>` (its card shows the estimate and the market chip) |
| a yearly price (B-2.6) | `zi:watch:<brand>/<handle>` of its watch (no card shows it) |
| a redirect | `zi:redirects` |

Every cached answer is read again after 300 seconds (`CACHE_SECONDS`) even without a purge, so any change shows within
5 minutes. A purge runs in the web server; a script outside it (the importer) has no page cache to purge, so its
changes show within those 5 minutes. Nothing else (leads, audit rows) purges the page cache.
