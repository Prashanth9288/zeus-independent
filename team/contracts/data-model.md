# Data model contract (tables and field names)

Writer: Person B. Reader: Person A (importers, loaders, pages, photos). A change arrives only by a pull request from
Person B that Person A reviews (guide section 6). The names below are exactly the names in plan v2 Task 8 ("Produces
these collections and fields"); `tests/integration/catalogue-access.int.test.ts` pins them.

## Tables (B-1.3)

| Slug | Fields |
|---|---|
| `brands` | `handle` (unique), `sourceHandle` (unique), `name`, `country`, `origin`, `founded`, `founders`, `ownership`, `tier`*, `story`, `whyCollectible`, `productionNote`, `website`, `instagramHandle`, `inStoreCollectionId`, `status` (`draft`, `active`, `archived`; default `draft`), `everActive` (default false), `shopifyVisibility` (`live`, `hidden`, `unknown`), `shopifySource` (`metaobject`, `theme_file`), `adsExcluded`* (default true), `underRetail`* (default false), `underRetailEvidence`* (group: `retailerName`, `url`, `checkedOn`, `verified`), `excluded`* (default false), `dataSourceNote`, `seoTitle`, `seoDescription` |
| `watch-collections` | `brand` (to `brands`), `name`, `handle` (unique: the brand's `sourceHandle`, or its `handle` if made by hand, a hyphen, then the name as a slug) |
| `watches` | `handle` (unique), `sourceHandle` (unique), `brand` (to `brands`), `watchCollection` (to `watch-collections`), `title`, `subtitle`, `reference`, `modelKey`, `editionType` (`regular`, `limited`, `unique`, `discontinued`, `unknown`), `productionStatus` (`in_production`, `discontinued`, `unique_or_commission`, `not_confirmed`), `audience` (`men`, `ladies`, `unisex`, `unspecified`), `lastChecked`; specs `caseMaterial`, `caseDiameterMm`, `caseDiameterText`, `caseText`, `thicknessMm`, `dialColour`, `strap`, `movement`, `calibre`, `powerReserveH`, `waterResistanceM`, `complications`, `limitedTo`, `yearIntroduced`, `yearDiscontinued`, `yearText`, `description`; retail and source `retailPriceUsd`, `retailPriceOriginal`, `retailCurrency`, `retailPriceAsOfText`, `retailSourceUrl`, `sourceUrl`, `importedAt`, `importRunId`, `importHash`; state `status` (default `draft`), `everActive` (default false), `shopifyVisibility`, `shopifySource`, `holdReasons` (text, many), `nextMarketRefresh`, `nextRetailRefresh`, `noDataUntil`; `percentClaim`* (group: `percent`, `reference`, `mrp`, `comparedPrice`, `currency`, `mrpUrl`, `comparedUrl`, `checkedOn`, `verified`) |
| `redirects` | `kind` (`brand`, `watch`), `from`, `to` |
| `images` | Person A's table (A-1.3 stand-in, A-1.7): `watch`, `brand`, `url`, `position`, `alt`, `credit`, `sourceUrl`, `permission`, `fillFrame` |

\* Owner-only: everyone who may read the table sees the field; only the owner sets it. For anyone else (editor, the
importer) the value is dropped and the safe default stays. The import never writes `percentClaim`.

There is no field for a selling price. `sourceHandle` is the record's Shopify handle: the import sets it once and
finds records by it, so a rename never creates a duplicate.

## Who may do what

| Table | Read | Create and edit | Delete |
|---|---|---|---|
| `brands`, `watches` | owner, editor, sales, the importer | owner, editor, the importer | nobody (archive instead) |
| `watch-collections`, `redirects` | owner, editor, sales, the importer | owner, editor, the importer | owner, editor, the importer |

Nobody signed in reads any of them through the API; the public pages read through `src/server/queries/` (B-2.3).

Brands and watches cannot be duplicated (`disableDuplicate: true`): a copy would carry the owner's evidence groups.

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
| `src/plugins/index.ts` | B | `plugins: Plugin[]` | B-1.7 (audit log) and B-2.3 (cache purge) add to it |

**Every custom admin screen checks who is signed in.** Payload does not send a signed-out visitor to the login page on
a custom screen, so each screen's component calls `requireScreen(` (the helper arrives with the first screen, B-2.12)
and refuses anyone without the screen's action. `tests/unit/admin-screens.test.ts` fails for a screen in either list
whose component file does not.

The Activate brand button is wired on `brands` by its path only:
`/components/admin/ActivateBrandButton#ActivateBrandButton` (Person A's file, a named export).
