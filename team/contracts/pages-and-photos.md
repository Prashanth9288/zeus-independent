# Pages and photos contract (C8 admin components and activation endpoint, C15)

Only writer: Person A. Person B reads it and asks for a change through an issue `[for A] ...`. A change goes through a
pull request by Person A that Person B reviews, and is announced in the daily sync. Names and props below never
change. Phase 2 replaces the insides of the stand-ins; in the returned shapes, Phase 2 may only add optional fields (it
never renames or removes one).

First version: A-1.3 (stand-ins), 2026-12-15. Every signature here is pinned by `tests/unit/pages/stand-ins.test.ts`
(the `expectTypeOf` pins fail under `pnpm typecheck`, the rest under `pnpm test:unit`).

The guide's contract table (section 6) names these blocks but does not list their props. The props below are the
smallest that fit Person B's page-data types (`src/server/queries/types.ts`); they are **proposed by A-1.3 and
fixed when Person B's review of the first pull request that carries this file is merged**. If a prop is wrong for a B
page, ask through an issue before building against it.

## C15: A's blocks that Person B's pages and screens call

### Money and CurrencySwitcher (`@/features/currency-switcher`)

| Component | Props | Renders (A-2.9) |
|---|---|---|
| `Money` | `{ usd: number \| null }` | the amount in the chosen currency, in whole units with its code (`USD 12,345`, `INR 1,049,325`); nothing at all when `usd` is `null`, negative or not a finite number, so a blank price stays blank |
| `CurrencySwitcher` | none | a currency selector with the day of the rate in use; only a line saying prices are shown in US dollars while no rate is stored |
| `CurrencyRates` | `{ children }` | its children, with the stored rates handed to the two above. The layout (Person A's) mounts it once; no other page or block needs it |

Every price and estimate on a page goes through `Money`, so the currency changes in one place. `usd` is the stored
value: prices are stored in US dollars only. The server always renders US dollars; the browser then takes the visitor's
stored choice (`zi-currency` in localStorage), or the currency of their locale when a rate for it is stored. A change by
the visitor fires `zi_currency_change` with `currency`.

`currentCurrency(): string` (same folder) is the code on screen, for click events (`widgets.md` C7). It is `USD` on the
server and wherever nothing else is chosen.

`useMoneyText(): (usd: number | null) => string` (same folder, client components only) is the same conversion as a plain
string, for places that cannot hold an element, such as a chart's labels and titles. A missing, negative or non-finite amount gives an empty string, as `Money` shows nothing for it.

Pure pieces, in `@/domain/currency` (no React, Next.js or Payload):

```ts
export const BASE_CURRENCY = 'USD'
export type Rate = { currency: string; perUsd: number; date: string; stale: boolean }
export function formatUsd(amount: number): string // 'USD 12,345'
```

### getRates() (`@/server/fx`)

```ts
export async function getRates(): Promise<Rate[]> // one Rate per currency: the latest dated rate and its stale flag
```

- `perUsd` is how many units of the currency one US dollar buys; `date` is `YYYY-MM-DD` and is never missing (an
  undated rate is never shown); `stale` is true when the source was down and the last dated rate was kept.
- **No page calls `getRates()`** (guide section 6.3): only the currency feature reads the day's rates, once, in
  `src/features/currency-switcher/load-rates.ts`. It is a `'use server'` file, so code in the browser may import the
  feature; it keeps the answer for an hour, and a failed read leaves the page in US dollars.
  `tests/unit/pages/stand-ins.test.ts` fails if any file under `src/app/` mentions `server/fx` or `getRates`.
- A-2.8 reads them from the `fx-rates` table: the latest dated row of each currency, US dollars first (always 1, never
  stale) and the others by code. With nothing stored there is only the US dollar.
- A rate is `stale` when nothing has saved its row for 30 hours. The table has no "last checked" field, so the job
  re-saves the day's row on every successful run.
- `runFxFetch(): Promise<Rate[]>` in `src/server/fx/index.ts` is the one function B-3.3's scheduler route calls. It
  stores the dated rows and returns the latest rate of every currency; a rate that run did not confirm is returned as
  stale. It throws, and touches nothing, while no rate source is approved (AP-21).
- The source is the European Central Bank's daily file (`src/server/fx/ecb.ts`; the owner's yes of 26 December 2026,
  AP-21). It writes units for one euro; we store units for one US dollar, so every figure is worked out. The bank asks
  to be named as the source and that a worked-out figure is said to be one: the line under a converted price does both
  and calls the price approximate. The bank publishes around 16:00 Central European Time on working days, so at a
  weekend the date stays Friday's and the rate is not stale. An answer more than five days old is not stored (issue 142):
  the source is stuck, so the job reports its rates as stale.
- `OFFERED_CURRENCIES` (`@/domain/currency`) is the fixed list of every currency a visitor may be offered, US dollars
  first. `offeredRates()` keeps only these; Person B's enquiry click accepts the same list.

### underRetailLine (`@/features/brand-gallery`)

```ts
export type UnderRetailWatch = { editionType: EditionType; productionStatus: ProductionStatus }
export type UnderRetailBrand = { handle: string }
export function underRetailLine(watch: UnderRetailWatch, brand: UnderRetailBrand): string | null
```

`underRetailLine` is the one function the brand cards (A-2.4) and the watch page (B-2.6) both call, so they follow the same
conditions (rule R4, decision D7): the brand's `underRetail` badge is on **and** `underRetailVerified` (the owner's ticked
evidence) is true, `productionStatus` is `in_production`, and `editionType` is `regular` or `limited`. It then returns
`'Under retail'`, with no percentage and no price; otherwise `null`. Both switches are off unless the page data says
otherwise, so nothing shows today. The two switches are read from the same `brand` object the caller passes (the B-2.3
optional fields), so the signature did not change.

**Brand page (A-2.4).** The address holds the choices: `?q=` search, `?collection=`, `?for=men|ladies`,
`?status=in_production|discontinued`, `?page=`. All of them go to `getBrandPage`. A card link opens the watch in Person B's
`WatchSheet` over the brand page (an intercepting route, `brands/[brand]/@sheet`); the same address loaded directly is the
watch page.

- **A card (PRD PUB-5)** shows the photo with its credit, the name, the reference, the size (`caseDiameterMm`, or else
  `caseDiameterText`), the market chip and the estimate line of `WatchCard.marketNote`, in the words of Person B's watch page
  (a test keeps them equal). The line gives the basis, the date and the first web link to a source; a note without a date or
  a web link shows neither chip nor estimate. When `underRetailLine` answers, the card says "Under retail" in place of both.
- **Ladies and Men** are shown only when `BrandPage.audiences` holds them (AP-17); both are shown when it is missing.
- **Page weight (AP-17):** the first view of a brand page stays under 100 KB without scripts and images, and its scripts under
  180 KB (`tests/e2e/pages/quality.spec.ts`, against a production build).

### Search-engine builders (`@/lib/seo`, A-2.5)

Every public page calls these; they take the page-data results as they are (contract C7) and read no price field.

```ts
export function readPublicBase(source?: Record<string, string | undefined>): string // ZI_PUBLIC_URL; unset = http://localhost:3000
export type HeadOptions = { base: string; indexing?: boolean }                      // indexing left out = isIndexingOn()
export type PageHead = { title: string; description: string; alternates: { canonical: string }; robots?: string }
export function hubHead(options: HeadOptions): PageHead
export function brandHead(page: BrandPage, options: HeadOptions): PageHead          // page 2+ gets its own canonical (?page=n)
export function watchHead(page: WatchPage, options: HeadOptions): PageHead
export function compareHead(options: HeadOptions): PageHead                          // /compare, without ?w=
export function hubJsonLd(o: { base: string }): JsonLd                              // CollectionPage
export function brandJsonLd(page: BrandPage, o: { base: string }): JsonLd           // CollectionPage about a Brand
export function watchJsonLd(page: WatchPage, o: { base: string }): JsonLd           // Product, never an offer
export function serializeJsonLd(value: unknown): string                             // safe inside <script type="application/ld+json">
export function buildSitemap(entries: SitemapEntries, options: HeadOptions): MetadataRoute.Sitemap
export function buildRobots(options: HeadOptions): MetadataRoute.Robots
export const hubPath: () => string; brandPath(h: string): string; watchPath(b: string, h: string): string
comparePath(): string // /compare (B-6.9); the watches chosen are in ?w=; never indexed, never in the sitemap
```

A page's `generateMetadata()` returns the head as it is (`PageHead` is a subset of Next's `Metadata`); the page puts
`serializeJsonLd(...)` in a `<script type="application/ld+json">` tag.

- **Indexing switch.** `robots` is `'noindex, nofollow'` (the value B-2.4's `X-Robots-Tag` header sends) while
  `isIndexingOn()` is false, and the key is absent once it is true. The builders read only that function.
- **Sitemap and robots.txt follow the same switch.** Off: `robots.txt` refuses every crawler and names no sitemap, and
  `/sitemap.xml` is an empty list (it would otherwise hand out the address of every page). On: the sitemap lists the hub and
  every active brand and watch, and `robots.txt` allows crawling and names `${base}/sitemap.xml`. One sitemap file holds
  50,000 addresses; `generateSitemaps()` for the 500-brand scale test is A-3.7's.
- **Words.** A watch has no SEO fields, so its title and description are built from brand, name, reference and a few
  structured facts (case material and size, movement, limited number); the watch's own free-text description and every
  retail price field are never read. A brand uses its `seoTitle` / `seoDescription` when it has them. The owner approved
  the wording on 26 December 2026 (AP-17, issue 97); it sits in `src/lib/seo/copy.ts` and `src/lib/seo/strings/en.ts`.
  Titles are at most 60 characters and end with ` | Zeus Independent`; descriptions at most 160. Four rules differ:
  1. A watch title does not end with the site name. When it is too long the name is cut, never the reference, which then
     stands in brackets at the end.
  2. "Rest of world" is not a country, so a brand description leaves it out. The stored country does not change.
  3. "Limited to 1 piece", and "pieces" for any other number.
  4. A brand's own `seoTitle` may have 70 characters, with ": Page N" inside them. A site name already at its end is
     taken off, and ` | Zeus Independent` is added only when the whole title still fits in 70.
- **Addresses are proposed.** The guide fixes only the `/apps/zi/` prefix (AP-29). `src/lib/seo/paths.ts` proposes the hub at
  `/`, a brand at `/brands/<handle>` and a watch at `/brands/<brand>/<handle>`; A-2.3 and A-2.4 build their route files to
  match, and one change in that file moves the canonical address, the JSON-LD and the sitemap together. `ZI_PUBLIC_URL`
  holds the origin and the prefix (for example `https://example.com/apps/zi`). A-2.2's answers decide whether the prefix
  is kept on the links; if one differs, A-2.5 corrects `paths.ts` and `site.ts` the same day.

### Photo writer: `src/server/photos/upload-photo.ts` and `uploadPhoto` (A-2.6)

A-2.6 puts a picture into **Shopify Files** and hands back the link for the photos table; the database never holds pixels.
The admin upload screen (A-2.7) and the photo copier (A-5.4) call `uploadPhoto` and pass `saveImage`; the command line
below only prints the record. **Nothing in A-2.6 has touched a real store:** its tests run on a fake Shopify.

- **Which store.** `resolveWriteTarget(request, env)` (`@/server/photos/write-guard`) decides, from the settings and the
  flags, and refuses with a coded `WriteRefused` (`bad-brand`, `dev-shop-missing`, `bad-dev-shop`, `dev-is-live`,
  `live-not-allowed`, `bad-allow-list`, `live-shop-missing`, `bad-live-shop`, `token-missing`). By default it can reach the
  **dev store only** (`SHOPIFY_DEV_SHOP` + `SHOPIFY_DEV_WRITE_TOKEN`), and `SHOPIFY_SHOP` must name the live store on a dev
  run too, so that the two can be told apart (issue 142). The live store (`SHOPIFY_SHOP` +
  `SHOPIFY_LIVE_WRITE_TOKEN`) needs the `--live` flag **and** the brand's own entry in `src/server/photos/live-allow-list.ts`
  (one entry per owner yes, AP-41; empty today; no wildcard). Without `--apply` a run is a dry run: it is guarded the same
  way, is handed no token and sends nothing.
- **What goes in.** `uploadPhoto(request, target, deps)` (`@/server/photos/uploader`): a **file** (JPEG, PNG, GIF, WebP or
  AVIF, judged from its first bytes and matching its extension, plain file name, up to 20 MB) or an **https address** (a
  plain address of a public site; Shopify fetches it itself, this server never downloads it). Alt text (at most 512), a credit
  (at most 200) and a source link are required: no credit and no link, no photo. It returns
  `{ url, alt, credit, sourceUrl, fileId }`; `saveImage` receives only the first four.
- **What comes back is checked again.** The link Shopify reports must pass the photo-link rule (https, `cdn.shopify.com`),
  and, when `ZI_SHOP_FILES_PREFIX` is set, must lie inside this shop's own folder. A save failure after a good upload says
  where the file is, with its link.
- **The photo-link rule gained a step.** `imageLinkProblem(url, status, contentType, shopPrefix?)` and the save hook
  `makeCheckImageLink(head, getPrefix?)` take the shop's folder; with it set, a link to another shop's file, or with a dot
  segment or an encoded dot, slash or backslash in the path, is refused. Unset, behaviour is exactly as before. The Python
  twin takes the same step: `image_link_problem(url, status, content_type, shop_prefix=None)`, `is_usable_image` and
  `is_valid_shop_prefix` in `importers/zi_importers/common/links.py`. Both read the `shopCases` and `shopPrefixes` examples
  in `tests/vectors/image-link.json`. An importer that judges photo links must pass the shop's folder itself: the Python
  rule does not read the setting.
- **Command.** `pnpm tsx src/server/photos/upload-photo.ts --brand <handle> (--file <path> | --address <https address>)
  --alt "..." --credit "..." --source "https://..." [--apply] [--live]`. Exit 0 done or dry run, 1 refused or failed, 2 the
  command was not written correctly. It reads `.env` only when run as a command, never when imported, and never prints the
  token.
- **Needs from the owner before a real upload:** AP-19 (the dev store and its write token) and, for the live store, AP-41.
  The Admin API version is `2026-10` and the app needs the `write_files` permission.

### Design system

The components in `src/components/ui/` and the tokens in `src/styles/` come with A-2.1. They are imported by Person B's
pages and never edited by B.

```ts
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'

<Button variant="default" | "outline" />          // a <button>, type "button" unless you say otherwise
<a className={buttonVariants({ variant: 'outline' })}>   // a link that looks like a button
cn('zi-text', on && 'zi:mt-4')                    // joins class names; the later of two clashing zi: utilities wins
```

- **Classes.** The design system's own classes start `zi-` (`zi-heading`, `zi-button`, `zi-field`, `zi-card`, ...). Never put
  `zi-text` on the same element as `zi-container`: it takes the centring away. Tailwind utilities are
  written with a colon, `zi:mt-4`, `zi:md:flex`, and are built only for class names found in `src/app/(frontend)/`,
  `src/components/ui/` and `src/features/`. A utility wins over a `zi-` class on the same element.
- **Fonts:** `zi:font-display` (titles) and the page's own font are two files in `src/styles/fonts/`. They hold the
  letters of Western Europe; any other letter shows in the next font of the list. No page loads a font from another site.
- **The dark block** is `zi-hero`, with a `zi-container` inside. In it, use the design system's own classes for text and
  links (they turn light and gold there); `zi:text-muted-foreground` stays dark and cannot be read on it. The only
  button for it is the gold one (`zi-button-primary`): the outline of the others is black.
- **Colours** are the tokens only: `ink`, `paper`, `brand`, and shadcn's `background`, `card`, `foreground`, `primary`,
  `secondary`, `muted`, `accent`, `border`, `ring` (with `-foreground` where shadcn has it). `zi:text-muted-foreground`
  is the muted text; `muted` and `accent` are soft backgrounds. Tailwind's own colours build nothing.
- **No base styles.** A new element keeps the browser's own margins and borders: `zi:border` needs a colour
  (`zi:border-border`).

## C8: admin components registered by file path

Each is a React component with **no props**, exported both by name and as the file's default export, in the file
named below. The path never moves; the real component reads the open record from the admin form.

| Component | File | Registered by | Filled in by |
|---|---|---|---|
| `TakeDownButton` | `src/components/admin/TakeDownButton.tsx` | A-1.7, on the Images table | A-1.8 |
| `PhotoUploader` | `src/components/admin/PhotoUploader.tsx` | A-1.7, on the Images table (a form field since A-2.7) | A-2.7 |
| `ActivateBrandButton` | `src/components/admin/ActivateBrandButton.tsx` | B-1.3, on the Brands table | A-1.14 |

`ImportPreview` is Person B's (see `widgets.md`). The stand-ins render one line saying they are not built yet.

The upload, take-down and activation endpoints are written below. `TakeDownButton` is the real one since A-1.8,
`ActivateBrandButton` since A-1.14 and `PhotoUploader` since A-2.7 (their files, exports and "no props" never changed).
`PhotoUploader` is drawn by a `ui` field, `photoUploader` (it stores nothing), not in the document-controls row: that row
is 44 px high.

### Take down a photo: `POST /api/photos/take-down` (A-1.8)

`src/app/api/photos/take-down/route.ts`. Only POST. Called by `TakeDownButton`.

| | |
|---|---|
| Who | a signed-in owner or editor (`can(role, 'catalogue:write')` and `can(role, 'admin:login')`). Nobody signed in: **401**. Sales or system user: **403**. The caller is judged before the body is read. |
| Request | `Content-Type: application/json` (anything else: **415**), body `{ "photoId": 12 }` (a whole number from 1 up, or the same in plain digits as text; anything else: **400**) |
| Reply 200 | `{ "ok": true, "status": "removed" }`, or `"already_removed"` if it was taken down before (nothing is written the second time) |
| Reply 404 | `{ "error": "..." }`: no photo with that number |
| Reply 500 | `{ "error": "..." }`: a fault; the reason is never in the reply |

It sets `permission` to `removed_on_request` and keeps the record, acting as the signed-in person with access rules on, so
the save-time rules and the audit log see who did it. The photo link is not checked again (the check runs only when the
link is new or changed), so a photo whose link has died can still be taken down. Every reply is JSON with
`cache-control: no-store`.

### Upload a photo: `POST /api/photos/upload` (A-2.7)

`src/app/api/photos/upload/route.ts`. Only POST. Called by `PhotoUploader`.

| | |
|---|---|
| Who | as for take-down: a signed-in owner or editor. Nobody signed in: **401**. Sales or system user: **403**. The caller is judged before the body is read. |
| Request | `multipart/form-data` (else **415**) with `brandId`, `alt`, `credit`, `sourceUrl` and either `file` or `address` (both or neither: **400**). A picture over 9 MB: **413**; the bytes are counted as they arrive, so a request without a length stops at the limit too. |
| Reply 200 | `{ "ok": true, "url": "https://cdn.shopify.com/..." }`. No record is written: the screen puts the link into the form and the editor's Save stores it. |
| Reply 404 | no brand with that number |
| Reply 422 | the upload service's reason (A-2.6): missing credit, not a picture, an address that is not public https, and so on |
| Reply 502 | Shopify did not accept it, or reported a link outside this shop's folder |
| Reply 503 | the upload settings are missing or wrong on this server; the message names the setting, never its value |
| Reply 500 | a fault; the reason is never in the reply |

It writes to the **dev store only** (`SHOPIFY_DEV_SHOP`, `SHOPIFY_DEV_WRITE_TOKEN`; `SHOPIFY_SHOP` must be set too),
whatever the form or the settings say. The 9 MB limit is under the 10 MB of a body that Next.js keeps behind the request guard. Every reply is JSON with
`cache-control: no-store`.

### Activate a brand: `POST /api/activation` (A-1.13)

`src/app/api/activation/route.ts`. Only POST. Called by `ActivateBrandButton`: first with `mode: "preview"`, then, when
the owner confirms, with `mode: "confirm"`.

| | |
|---|---|
| Who | the owner only (`canActivateBrands(role)`). Nobody signed in: **401**. Editor, sales or system user: **403**. The caller is judged before the body is read. |
| Request | `Content-Type: application/json` (else **415**), body `{ "brandId": 10, "mode": "preview" \| "confirm", "includeNotLive": false }`. `brandId` as for `photoId`. `includeNotLive` is optional and must be `true` or `false` (the box "include records that were not live on Shopify"; off unless sent as `true`). Anything else: **400**. |

Reply **200** for `mode: "preview"` (nothing is written):

```json
{ "ok": true, "mode": "preview",
  "brand": { "id": 10, "handle": "sample-atelier", "status": "draft" },
  "counts": { "activate": 12, "stayDraft": 3, "alreadyActive": 0, "archived": 0 },
  "reasons": { "no source link": 2, "held for review": 1 } }
```

Reply **200** for `mode: "confirm"`:

```json
{ "ok": true, "mode": "confirm", "brandActivated": true, "activated": 12,
  "refused": [ { "id": 41, "message": "..." } ],
  "counts": { "activate": 12, "stayDraft": 3, "alreadyActive": 0, "archived": 0 },
  "reasons": { "no source link": 2, "held for review": 1 } }
```

- `reasons` keys are drawn from: `no reference or name`, `no brand`, `excluded brand`, `no source link`, `held for review`,
  `not live on Shopify`. A watch with two reasons is counted under both. Only counts leave the server, never the watches.
- `refused` lists watches that a save rule (Person B's hooks) would not let go active, with the rule's own words; the
  rest still go active.
- Other replies: **404** no such brand; **409** the brand is excluded (the owner's list or its flag) or archived, checked
  before anything changes; **422** `{ "error" }` a save rule refused the brand itself; **500** a fault. A run that stopped
  halfway answers **500** with `{ "error", "brandActivated", "activated", "remaining" }`, and pressing Activate again
  finishes the job (a second run only does what is left, and activates nothing more once everything is done).
- The brand is activated first, then each complete watch, as the signed-in owner with access rules on. A watch that is
  already active or archived is left alone; a draft watch needs `missingForActivation` (Person B's rule) to be empty and,
  unless the box is ticked, must not be known to have been hidden on Shopify.

**Field names read by the service (the names in Person B's `team/contracts/data-model.md`):** on a brand `handle`, `status` (`draft`/`active`/`archived`), `excluded`; on a watch
`brand` (the relationship), `title`, `reference`, `sourceUrl`, `holdReasons` (a list of texts), `status`, `shopifyVisibility`
(`live`/`hidden`/`unknown`, or empty for a watch made by hand). They are read in one place
(`src/server/activation/activate-brand.ts`), so a different name is a one-line change.

## Photos table (`Images`, slug `images`)

Stand-in from A-1.3 (`src/collections/Images.ts`), finished by A-1.7. Person B's `Photo` type in
`src/server/queries/types.ts` reads these fields; B-1.3 may now replace the provisional note on `credit` and
`sourceUrl`.

| Field | Type | Notes |
|---|---|---|
| `watch` | relationship to `watches`, required | |
| `brand` | relationship to `brands`, required | |
| `url` | text, required | a `cdn.shopify.com` address (`imageLinkProblem`, A-1.5; checked on save by A-1.7) |
| `position` | number, required, default 0 | order of the photos of one watch |
| `alt` | text | |
| `credit` | text | the line shown under the photo (R9) |
| `sourceUrl` | text | where the photo came from (R9) |
| `permission` | select, required, default `not_cleared` | `public_credited`, `cleared`, `not_cleared`, `removed_on_request` (rule `isPhotoVisible`) |
| `fillFrame` | checkbox, default false | the photo fills its frame instead of fitting inside it |

- **No delete, for anyone.** A take-down sets `permission` to `removed_on_request` and keeps the record. A photo with a
  removed permission is never returned by a page-data function.
- Read needs the role action `catalogue:read`, create and update need `catalogue:write` (`src/access/roles.ts`).
- **Only the owner clears a photo** (issue 120). From an editor or the importer's account a new photo is stored as
  `not_cleared`, whatever was sent. An editor may take a photo down or set it back to `not_cleared`; the importer's account
  may only do the second. Once a photo is `removed_on_request`, only the owner changes its state. A refused value is
  dropped without an error and the stored state stays, so a caller that must know reads the saved record.
- **A cleared photo that changes is not cleared any more** (issue 142): when anyone but the owner changes the `url` or the
  `watch` of a photo that is `cleared` or `public_credited`, the save sets it back to `not_cleared`.
- Pixels are never stored: only the link, the credit and the permission state.
- `relationTo` is cast once in the file because `payload-types.ts` does not know `watches` and `brands` until B-1.3
  regenerates it; A-1.7 removes the cast.

## A's lists that Person B's index files join (guide section 4.4)

```ts
// src/collections/registry-a.ts   (B-1.3's src/collections/index.ts imports it)
export const collectionsA: CollectionConfig[] // [Images]
// src/admin-screens-a.ts          (B-1.3's src/admin-screens.ts imports it)
export type AdminScreenA = { name: string; path: `/${string}`; component: string }
export const adminScreensA: readonly AdminScreenA[] // empty
```

The export names `collectionsA` and `adminScreensA` and the `AdminScreenA` shape are proposed by A-1.3 (the guide fixes the
file names, not the export names). If B-1.3 needs different ones, ask through an issue before building the index files.

## Redirect script: `src/server/shopify/redirects.ts` (A-3.3)

- **Command.** `pnpm tsx src/server/shopify/redirects.ts --export data/export/<date> --extract <folder>` with `--out`,
  `--baseline`, `--apply`, `--live`, `--record`; or `--rollback <record file>`. Without `--apply` it makes no request. It
  writes to the dev store unless `--live` is given, and needs `SHOPIFY_SHOP` named either way so a live store typed into the
  dev setting is refused. Both names must be exactly `<name>.myshopify.com`, in lower case, on every run. The app behind the write token needs read and write on metaobjects, content (pages) and online
  store navigation (redirects).
- **Record.** Every change is written to the record file before it is made (`page-off`, `redirect-planned`), because
  Shopify can carry out a change whose answer is lost. `--rollback` therefore looks at the store first: it publishes only the
  recorded pages that are off, and removes only the redirects it made or asked for.
- **Proposed: the extract's shape (asked of Person B, B-1.12).** A folder with `brands.jsonl` and `watches.jsonl`, one
  object per line with the data model's field names: `handle`, `sourceHandle`, `status`; a watch also `brand` (the brand's
  `handle`) and `shopifySource`. Not agreed yet.
- **Proposed fallbacks (for the owner).** A brand with no active page goes to the hub. A watch with no active page goes to
  its brand's page when that is active, otherwise to the hub.
- **Old pages.** `/pages/zi-brand/{handle}` and `/pages/zi-watch/{handle}` are metaobject entries: taking one off sets it to
  draft. `/pages/zeus-independent` is an ordinary page and is unpublished.

## Taking the old metaobjects off (A-4.2)

```
python -m zi_importers.migrate.archive_metaobjects --export data/export/<date>              dry run, asks nothing
python -m zi_importers.migrate.archive_metaobjects --export data/export/<date> --apply [--live]
python -m zi_importers.migrate.archive_metaobjects --undo <record file> --apply [--live]
```

"Archive" here means **unpublish** (status draft); nothing is deleted. That meaning is Person A's proposal. It stops if
the store holds a `zi_` record the export does not, or if it cannot write its record file. The two shop names, the record
and `--undo` work as they do for the redirect script above.

## Addresses in other languages (A-6.8)

English stays at `/`, `/brands/<handle>` and `/brands/<brand>/<handle>`. Each other language (AP-40, none chosen yet) has
`/<code>` and `/<code>/brands/<handle>`, with hreflang pairs and `x-default` on the English address. `hubPath` and
`brandPath` in `src/lib/seo/paths.ts` take the code as their last argument.

For B-6.11 (watch pages): add the route `src/app/(frontend)/[lang]/brands/[brand]/[watch]/page.tsx` (ask A), keep your
words in your own feature folders, one file per language, read the language in a browser block with `useLanguage()`
from `@/components/ui/language`, and give `watchPath`, the watch head and the sitemap a language argument (ask A). Until
then a card on a translated brand page opens the English watch page.

## App Proxy: what Shopify's documentation says (A-2.2; NOT yet confirmed on the dev store)

Source: https://shopify.dev/docs/apps/build/online-store/app-proxies ("Liquid response").

| Question | What the documentation says | What it means for us |
|---|---|---|
| Header and footer around the page | Only an answer with `Content-Type: application/liquid` is drawn inside the theme; anything else is passed to the browser as it is | Next.js pages answer `text/html`, so they would show **without** the store's header and footer |
| Links | Addresses in the answer are not rewritten; build them from the `path_prefix` parameter | Our links are written from the root (`/brands/…`) and would leave `/apps/zi` |
| Styles and scripts | (same: nothing is rewritten) | `/_next/…` would be asked of the store, not the app: an absolute asset address is needed |
| Redirects | 30x answers are followed by Shopify | A renamed brand or watch would show under its old address; no 301 reaches the browser |
| Page title and meta, noindex header | Not stated | The trial must observe both |

The trial (run on your own computer, dev store only, AP-18): set `ZI_PROXY_TRIAL=1` and `ZI_PAGE_GUARD=off`, run
`pnpm dev`, then `pnpm tsx "src/app/(frontend)/trial/gateway.ts"`, point a free tunnel at **port 3100** (never 3000), set
the dev proxy app's address to `<tunnel>/trial`, and set `ZI_PUBLIC_URL` to the tunnel's address. Open `/apps/zi` (the
ordinary answer) and `/apps/zi/liquid`. Then A-2.10: `tests/e2e/pages/dev-store-styles.spec.ts`. Delete
`src/app/(frontend)/trial/` afterwards.

[for B] The links and files above need `basePath` / `assetPrefix` in `next.config.ts` (or another answer), and the
request guard must let the chosen address through. If the files then come from another address than the page, the two
fonts (`/_next/static/media/*.woff2`, A-2.1) also need `Access-Control-Allow-Origin`; without it a visitor sees the next
font in the list, and nothing breaks.
