import type { Payload, Where } from 'payload'

import type { Brand, Watch } from '../../payload-types'
import { AUDIENCE_BUTTONS, BRAND_PAGE_SIZE, likeLiteral, normaliseSearch, pageNumber, visiblePhotos, type StoredPhoto } from './shape'
import type {
  Audience,
  BrandPage,
  BrandPageQuery,
  BrandSummary,
  EditionType,
  MarketNoteView,
  Hub,
  Photo,
  ProductionStatus,
  SitemapEntries,
  ValuePoint,
  WatchCard,
  WatchDetailData,
  WatchPage,
} from './types'

// B-2.3 (PRD PUB-3, contract C7): the database reads behind the page-data functions. Every read is the public
// view: active brands and watches only, photos only when rule R9 allows. The catalogue tables are staff-only through
// the API, so these read with overrideAccess and apply the public rules themselves. index.ts caches them.

const ACTIVE: Where = { status: { equals: 'active' } }
const SHOWABLE_PERMISSIONS = ['public_credited', 'cleared']
const OTHER_VERSIONS_MAX = 50

type Id = number | string
const idOf = (value: unknown): Id | null => {
  if (typeof value === 'number' || typeof value === 'string') return value
  if (value && typeof value === 'object' && 'id' in value) return (value as { id: Id }).id
  return null
}
const read = { depth: 0, overrideAccess: true } as const

async function activeBrand(payload: Payload, handle: string): Promise<Brand | null> {
  const { docs } = await payload.find({
    collection: 'brands',
    where: { and: [{ handle: { equals: handle } }, ACTIVE] },
    limit: 1,
    pagination: false,
    ...read,
  })
  return docs[0] ?? null
}

const activeWatchCount = async (payload: Payload, brandId: Id, ...only: Where[]): Promise<number> =>
  (await payload.count({ collection: 'watches', where: { and: [{ brand: { equals: brandId } }, ACTIVE, ...only] }, overrideAccess: true })).totalDocs

/** The Ladies and Men buttons with at least one active watch of the brand behind them (AP-17). */
async function audiencesOf(payload: Payload, brandId: Id): Promise<BrandPage['audiences']> {
  const counts = await Promise.all(AUDIENCE_BUTTONS.map((audience) => activeWatchCount(payload, brandId, { audience: { equals: audience } })))
  return AUDIENCE_BUTTONS.filter((_, i) => counts[i] > 0)
}

function summary(b: Brand, referenceCount: number): BrandSummary {
  return {
    handle: b.handle,
    name: b.name,
    country: b.country ?? null,
    tier: b.tier ?? null,
    story: b.story ?? null,
    website: b.website ?? null,
    instagramHandle: b.instagramHandle ?? null,
    seoTitle: b.seoTitle ?? null,
    seoDescription: b.seoDescription ?? null,
    referenceCount,
    underRetail: b.underRetail === true,
    underRetailVerified: b.underRetailEvidence?.verified === true,
  }
}

/** The visible photos of each watch, in position order (rule R9). */
async function photosOf(payload: Payload, watchIds: Id[]): Promise<Map<string, Photo[]>> {
  const byWatch = new Map<string, Photo[]>()
  if (watchIds.length === 0) return byWatch
  const { docs } = await payload.find({
    collection: 'images',
    where: { and: [{ watch: { in: watchIds } }, { permission: { in: SHOWABLE_PERMISSIONS } }] },
    sort: 'position',
    pagination: false,
    ...read,
  })
  const rows = new Map<string, (StoredPhoto & { watch: unknown })[]>()
  for (const doc of docs as unknown as (StoredPhoto & { watch: unknown })[]) {
    const key = String(idOf(doc.watch))
    rows.set(key, [...(rows.get(key) ?? []), doc])
  }
  for (const [key, list] of rows) byWatch.set(key, visiblePhotos(list))
  return byWatch
}

async function collectionsOf(payload: Payload, brandId: Id): Promise<{ id: Id; handle: string; name: string }[]> {
  const { docs } = await payload.find({
    collection: 'watch-collections',
    where: { brand: { equals: brandId } },
    sort: 'name',
    pagination: false,
    ...read,
  })
  return docs.map((c) => ({ id: c.id, handle: c.handle, name: c.name }))
}

// marketNote is left out (not null) when the caller does not read it: the watch page keeps its note on the page itself.
function card(w: Watch, brand: Brand, collectionHandle: string | null, photo: Photo | null, marketNote?: MarketNoteView | null): WatchCard {
  return {
    handle: w.handle,
    brandHandle: brand.handle,
    brandName: brand.name,
    title: w.title,
    subtitle: w.subtitle ?? null,
    reference: w.reference ?? null,
    collectionHandle,
    editionType: (w.editionType ?? 'unknown') as EditionType,
    productionStatus: (w.productionStatus ?? 'not_confirmed') as ProductionStatus,
    audience: (w.audience ?? 'unspecified') as Audience,
    photo,
    caseDiameterMm: w.caseDiameterMm ?? null,
    caseDiameterText: w.caseDiameterText ?? null,
    ...(marketNote === undefined ? {} : { marketNote }),
  }
}

async function cards(payload: Payload, watches: Watch[], brand: Brand, handles: Map<string, string>): Promise<WatchCard[]> {
  const ids = watches.map((w) => w.id)
  const [photos, notes] = await Promise.all([photosOf(payload, ids), latestMarketNotes(payload, ids)])
  return watches.map((w) => {
    const collectionId = idOf(w.watchCollection)
    const collectionHandle = collectionId === null ? null : (handles.get(String(collectionId)) ?? null)
    return card(w, brand, collectionHandle, photos.get(String(w.id))?.[0] ?? null, notes.get(String(w.id)) ?? null)
  })
}

export async function readHub(payload: Payload): Promise<Hub> {
  const { docs } = await payload.find({ collection: 'brands', where: ACTIVE, sort: 'name', pagination: false, ...read })
  const brands = await Promise.all(
    docs.map(async (b) => ({
      handle: b.handle,
      name: b.name,
      country: b.country ?? null,
      tier: b.tier ?? null,
      referenceCount: await activeWatchCount(payload, b.id),
    })),
  )
  return { brands }
}

export async function readBrandPage(payload: Payload, handle: string, query: BrandPageQuery = {}): Promise<BrandPage | null> {
  const b = await activeBrand(payload, handle)
  if (!b) return null
  const collections = await collectionsOf(payload, b.id)
  const page = pageNumber(query.page)
  const brandSummary = summary(b, await activeWatchCount(payload, b.id))
  const empty = {
    brand: brandSummary,
    collections: collections.map(({ handle: h, name }) => ({ handle: h, name })),
    audiences: await audiencesOf(payload, b.id),
    page,
    pageSize: BRAND_PAGE_SIZE,
  }

  const filters: Where[] = [{ brand: { equals: b.id } }, ACTIVE]
  const search = normaliseSearch(query.search)
  if (search) {
    // `contains` is a database ilike: % and _ are made literal, so they match only themselves.
    const literal = likeLiteral(search)
    filters.push({ or: [{ title: { contains: literal } }, { subtitle: { contains: literal } }, { reference: { contains: literal } }] })
  }
  if (query.collection) {
    const chosen = collections.find((c) => c.handle === query.collection)
    if (!chosen) return { ...empty, items: [], total: 0 }
    filters.push({ watchCollection: { equals: chosen.id } })
  }
  if (query.audience) filters.push({ audience: { equals: query.audience } })
  if (query.production) filters.push({ productionStatus: { equals: query.production } })

  // One page from the database, never the whole brand: the first view stays small even for 2,000 references.
  const found = await payload.find({ collection: 'watches', where: { and: filters }, sort: 'title', limit: BRAND_PAGE_SIZE, page, ...read })
  const handles = new Map(collections.map((c) => [String(c.id), c.handle]))
  return { ...empty, items: await cards(payload, found.docs, b, handles), total: found.totalDocs }
}

export async function readWatchPage(payload: Payload, brandHandle: string, handle: string): Promise<WatchPage | null> {
  const b = await activeBrand(payload, brandHandle)
  if (!b) return null
  const { docs } = await payload.find({
    collection: 'watches',
    where: { and: [{ handle: { equals: handle } }, { brand: { equals: b.id } }, ACTIVE] },
    limit: 1,
    pagination: false,
    ...read,
  })
  const w = docs[0]
  if (!w) return null
  const collections = await collectionsOf(payload, b.id)
  const handles = new Map(collections.map((c) => [String(c.id), c.handle]))
  const photos = (await photosOf(payload, [w.id])).get(String(w.id)) ?? []
  const collectionId = idOf(w.watchCollection)
  const base = card(w, b, collectionId === null ? null : (handles.get(String(collectionId)) ?? null), photos[0] ?? null)

  const watch: WatchDetailData = {
    ...base,
    photo: photos[0] ?? null,
    caseMaterial: w.caseMaterial ?? null,
    caseDiameterMm: w.caseDiameterMm ?? null,
    caseDiameterText: w.caseDiameterText ?? null,
    caseText: w.caseText ?? null,
    thicknessMm: w.thicknessMm ?? null,
    dialColour: w.dialColour ?? null,
    strap: w.strap ?? null,
    movement: w.movement ?? null,
    calibre: w.calibre ?? null,
    powerReserveH: w.powerReserveH ?? null,
    waterResistanceM: w.waterResistanceM ?? null,
    complications: w.complications ?? null,
    limitedTo: w.limitedTo ?? null,
    yearIntroduced: w.yearIntroduced ?? null,
    yearDiscontinued: w.yearDiscontinued ?? null,
    yearText: w.yearText ?? null,
    description: w.description ?? null,
    retailPriceUsd: w.retailPriceUsd ?? null,
    retailPriceOriginal: w.retailPriceOriginal ?? null,
    retailCurrency: w.retailCurrency ?? null,
    retailPriceAsOfText: w.retailPriceAsOfText ?? null,
    retailSourceUrl: w.retailSourceUrl ?? null,
    modelKey: w.modelKey ?? null,
    lastChecked: w.lastChecked ?? null,
  }

  let otherVersions: WatchCard[] = []
  if (w.modelKey) {
    const others = await payload.find({
      collection: 'watches',
      where: { and: [{ brand: { equals: b.id } }, { modelKey: { equals: w.modelKey } }, { id: { not_equals: w.id } }, ACTIVE] },
      sort: 'title',
      limit: OTHER_VERSIONS_MAX,
      pagination: false,
      ...read,
    })
    otherVersions = await cards(payload, others.docs, b, handles)
  }

  const [marketNote, valueHistory] = await Promise.all([latestMarketNote(payload, w.id), yearlyPrices(payload, w.id)])
  return { brand: summary(b, await activeWatchCount(payload, b.id)), watch, photos, otherVersions, marketNote, valueHistory }
}

const BASES = ['brand_list_price', 'auction_results', 'dealer_listings', 'mixed'] as const
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

type StoredNote = { basis?: unknown; lowUsd?: unknown; highUsd?: unknown; date?: unknown; sources?: unknown[] | null; position?: MarketNoteView['position'] | null; scope?: MarketNoteView['scope'] | null }

/** A stored market note shaped for the pages; null when its basis is not one the pages know. */
function noteView(note: StoredNote | undefined): MarketNoteView | null {
  if (!note || !BASES.includes(note.basis as (typeof BASES)[number])) return null
  return {
    lowUsd: numberOrNull(note.lowUsd),
    highUsd: numberOrNull(note.highUsd),
    date: String(note.date).slice(0, 10),
    basis: note.basis as MarketNoteView['basis'],
    sources: (note.sources ?? []).filter((s): s is string => typeof s === 'string'),
    position: note.position ?? null,
    scope: note.scope ?? null,
  }
}

// The latest by its date; of two notes on the same day, the one written last.
const LATEST_FIRST = ['-date', '-createdAt']

/** B-2.6: the watch's latest market note (by its date), shaped for the page; null when it has none. */
async function latestMarketNote(payload: Payload, watchId: Id): Promise<MarketNoteView | null> {
  const { docs } = await payload.find({
    collection: 'market-notes',
    where: { watch: { equals: watchId } },
    sort: LATEST_FIRST,
    limit: 1,
    pagination: false,
    ...read,
  })
  return noteView(docs[0])
}

/**
 * For A-2.4: the latest market note of each of these watches (one page of cards at most), in one read. A watch with
 * no note, or whose latest note has a basis the pages do not know, has no entry, as on its watch page.
 */
async function latestMarketNotes(payload: Payload, watchIds: Id[]): Promise<Map<string, MarketNoteView>> {
  const notes = new Map<string, MarketNoteView>()
  if (watchIds.length === 0) return notes
  const { docs } = await payload.find({
    collection: 'market-notes',
    where: { watch: { in: watchIds } },
    sort: LATEST_FIRST,
    pagination: false,
    ...read,
  })
  const seen = new Set<string>()
  for (const note of docs) {
    const watchId = idOf(note.watch)
    if (watchId === null || seen.has(String(watchId))) continue
    seen.add(String(watchId))
    const view = noteView(note)
    if (view) notes.set(String(watchId), view)
  }
  return notes
}

/** B-2.6: the watch's stored yearly prices, in year order, exactly as stored. */
async function yearlyPrices(payload: Payload, watchId: Id): Promise<ValuePoint[]> {
  const { docs } = await payload.find({
    collection: 'value-history',
    where: { watch: { equals: watchId } },
    sort: 'year',
    pagination: false,
    ...read,
  })
  return docs.map((d) => ({ year: d.year, usd: d.usd }))
}

const isoDate = (value: unknown): string => new Date(String(value)).toISOString()

export async function readSitemap(payload: Payload): Promise<SitemapEntries> {
  const { docs: brands } = await payload.find({
    collection: 'brands',
    where: ACTIVE,
    sort: 'name',
    pagination: false,
    select: { handle: true, updatedAt: true },
    ...read,
  })
  if (brands.length === 0) return { brands: [], watches: [] }
  const handleOf = new Map(brands.map((b) => [String(b.id), b.handle]))
  const { docs: watches } = await payload.find({
    collection: 'watches',
    where: { and: [{ brand: { in: brands.map((b) => b.id) } }, ACTIVE] },
    sort: 'handle',
    pagination: false,
    select: { handle: true, brand: true, updatedAt: true },
    ...read,
  })
  return {
    brands: brands.map((b) => ({ handle: b.handle, updatedAt: isoDate(b.updatedAt) })),
    watches: watches.map((w) => ({
      brandHandle: handleOf.get(String(idOf(w.brand))) ?? '',
      handle: w.handle,
      updatedAt: isoDate(w.updatedAt),
    })),
  }
}
