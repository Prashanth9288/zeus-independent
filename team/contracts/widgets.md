# Widgets contract (C7, C8 ImportPreview part, C13, C14)

Only writer: Person B. Person A reads it and asks for a change through an issue. A change goes through a pull
request by Person B that Person A reviews, and is announced in the daily sync. Names and props below never change;
Phase 2 replaces the insides of the stand-ins and may only add optional fields to the returned shapes.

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
export function track(event: ZiEvent, props?: TrackProps): void // stand-in: does nothing; B-2.1 sends GA4 events
```

## C7: blocks and functions Person A calls

### WhatsApp links (`src/domain/whatsapp/links.ts`)

```ts
export type LinkWatch = { handle: string; brandName: string; reference: string | null; title: string }
export function enquiryUrl(watch: LinkWatch): string            // code exactly ZI-{handle}
export function sellUrl(watch?: LinkWatch): string              // code exactly ZI-SELL-{handle}, or ZI-SELL
export function quoteUrl(watch: LinkWatch): string              // shares the enquiry code ZI-{handle} (AP-17)
export function takedownUrl(watchHandle: string, sourceUrl: string): string // code ZI-PHOTO-{handle}
```

### Enquiry blocks (`src/features/enquiry/`)

| Component | Props | Stand-in renders |
|---|---|---|
| `EnquiryButtons` | `{ watch: LinkWatch }` | "Enquire on WhatsApp" (`enquiryUrl`) and the `QuoteButton` |
| `QuoteButton` | `{ watch: LinkWatch }` | "Get a quote" (`quoteUrl`) |
| `SellButton` | `{ watch?: LinkWatch }` | "Sell or trade your timepiece" (`sellUrl`); without a watch, the brand page's Sell block |

A `WatchCard` from `getBrandPage` already has the four `LinkWatch` fields, so a card can be passed as `watch`.

### Page blocks

| Import from | Component | Props | Rendered by |
|---|---|---|---|
| `@/features/legal` | `PhotoCredit` | `{ credit: string; sourceUrl: string; watchHandle: string }` | Person A's brand cards and Person B's watch page, under every photo (R9) |
| `@/features/watch-detail` | `WatchDetail` | `{ page: WatchPage }` (the result of `getWatchPage`) | Person A's watch route |
| `@/features/compare` | `Compare`, `MAX_COMPARE` (3) | `{ watches: WatchPage[] }` | Person A's compare route |
| `@/features/instagram-feed` | `InstagramFeed` | none | Person A's hub and brand pages, below the first view |

### Security headers (`src/lib/security-headers.ts`)

```ts
export type SecurityHeader = { key: string; value: string }
export function isIndexingOn(): boolean        // stand-in: false; the one switch for indexing (AP-31)
export function securityHeaders(): SecurityHeader[] // stand-in: []; called only by Person B's next.config.ts (B-2.4)
```

### Page-data functions (`src/server/queries/index.ts`)

Pages read data only through these. The stand-ins return typed sample data (made-up brands `sample-atelier` with
30 active references, `sample-maison` with 2, and the draft brand `sample-draft`, which is never returned) and do
not import payload. All types are exported from `@/server/queries`; their fields are in
`src/server/queries/types.ts` and follow `team/contracts/data-model.md`.

```ts
export function getHub(): Promise<Hub>
// Hub = { brands: { handle, name, country, tier, referenceCount }[] }, active brands only

export function getBrandPage(handle: string, query?: BrandPageQuery): Promise<BrandPage | null>
// BrandPageQuery = { search?: string; collection?: string; audience?: Audience; production?: ProductionStatus; page?: number }
// BrandPage = { brand: BrandSummary; collections: { handle, name }[]; items: WatchCard[]; total: number; page: number; pageSize: number }
// The search runs over every reference of the brand, never only the loaded cards; page starts at 1; null for an unknown or inactive brand.

export function getWatchPage(brandHandle: string, handle: string): Promise<WatchPage | null>
// WatchPage = { brand: BrandSummary; watch: WatchDetailData; photos: Photo[]; otherVersions: WatchCard[] }
// null unless the watch is active and belongs to that active brand.

export function redirectFor(kind: 'brand' | 'watch', from: string): Promise<RedirectRow | null>
// RedirectRow = { kind: 'brand' | 'watch'; from: string; to: string } (contract C11); the not-found page builds the new address.

export function getSitemapEntries(): Promise<SitemapEntries>
// SitemapEntries = { brands: { handle, updatedAt }[]; watches: { brandHandle, handle, updatedAt }[] }, active records only; updatedAt is an ISO date string.
```

`Photo = { url, alt, credit, sourceUrl, position, fillFrame }`; a photo taken down (`removed_on_request`) is never
returned. `Audience = 'men' | 'ladies' | 'unisex' | 'unspecified'`; `ProductionStatus = 'in_production' |
'discontinued' | 'unique_or_commission' | 'not_confirmed'`; `EditionType = 'regular' | 'limited' | 'unique' |
'discontinued' | 'unknown'`.

## C8: the import preview (Person B's part)

| Path | Export | Registered by | Filled in by |
|---|---|---|---|
| `src/components/admin/ImportPreview.tsx` | default export and named `ImportPreview` | B-1.5, on the ImportRuns table, by its file path | B-5.6 |

The path never moves. B-1.5 writes the import preview endpoint next to this row.

## C13: cache tags and purge

Written by B-2.3 (not yet).
