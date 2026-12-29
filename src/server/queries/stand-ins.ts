// Contract C7: the B-1.4 stand-ins of the page-data functions: typed sample data, no payload, no database.
// B-2.3 moved them here from index.ts, which now holds the real queries with the same names and shapes. The unit-test
// project (vitest.config.mts) resolves `@/server/queries` to this file, because unit tests run without a database;
// the integration tests and the app use the real index.ts.
import { type ComparePick, loadCompare } from '../../domain/rules/compare'
import {
  SAMPLE_BRANDS,
  SAMPLE_MARKET_NOTES,
  SAMPLE_REDIRECTS,
  SAMPLE_VALUE_HISTORY,
  SAMPLE_WATCHES,
  type SampleBrand,
  type SampleWatch,
} from './sample-data'
import type {
  BrandPage,
  BrandPageQuery,
  BrandSummary,
  Hub,
  RedirectRow,
  SitemapEntries,
  WatchCard,
  WatchPage,
} from './types'

import { AUDIENCE_BUTTONS, BRAND_PAGE_SIZE } from './shape'

export type * from './types'
export { BRAND_PAGE_SIZE }

const activeBrands = (): SampleBrand[] => SAMPLE_BRANDS.filter((b) => b.status === 'active')
const activeBrand = (handle: string): SampleBrand | undefined => activeBrands().find((b) => b.handle === handle)
const activeWatchesOf = (brandHandle: string): SampleWatch[] =>
  SAMPLE_WATCHES.filter((w) => w.status === 'active' && w.brandHandle === brandHandle)

const summary = (b: SampleBrand): BrandSummary => ({
  handle: b.handle,
  name: b.name,
  country: b.country,
  tier: b.tier,
  story: b.story,
  website: b.website,
  instagramHandle: b.instagramHandle,
  seoTitle: b.seoTitle,
  seoDescription: b.seoDescription,
  referenceCount: activeWatchesOf(b.handle).length,
})

const card = (w: SampleWatch): WatchCard => ({
  handle: w.handle,
  brandHandle: w.brandHandle,
  brandName: w.brandName,
  title: w.title,
  subtitle: w.subtitle,
  reference: w.reference,
  collectionHandle: w.collectionHandle,
  editionType: w.editionType,
  productionStatus: w.productionStatus,
  audience: w.audience,
  photo: w.photo ? { ...w.photo } : null,
  caseDiameterMm: w.caseDiameterMm,
  caseDiameterText: w.caseDiameterText,
  marketNote: SAMPLE_MARKET_NOTES[w.handle] ? { ...SAMPLE_MARKET_NOTES[w.handle], sources: [...SAMPLE_MARKET_NOTES[w.handle].sources] } : null,
})

export async function getHub(): Promise<Hub> {
  return {
    brands: activeBrands().map((b) => {
      const { handle, name, country, tier, referenceCount } = summary(b)
      return { handle, name, country, tier, referenceCount }
    }),
  }
}

export async function getBrandPage(handle: string, query: BrandPageQuery = {}): Promise<BrandPage | null> {
  const b = activeBrand(handle)
  if (!b) return null
  const search = query.search?.trim().toLowerCase() ?? ''
  const matches = activeWatchesOf(handle).filter(
    (w) =>
      (!search || [w.title, w.subtitle, w.reference].some((text) => text?.toLowerCase().includes(search))) &&
      (!query.collection || w.collectionHandle === query.collection) &&
      (!query.audience || w.audience === query.audience) &&
      (!query.production || w.productionStatus === query.production),
  )
  const page = query.page !== undefined && Number.isFinite(query.page) ? Math.max(1, Math.floor(query.page)) : 1
  const start = (page - 1) * BRAND_PAGE_SIZE
  return {
    brand: summary(b),
    collections: b.collections.map((c) => ({ ...c })),
    audiences: AUDIENCE_BUTTONS.filter((audience) => activeWatchesOf(handle).some((w) => w.audience === audience)),
    items: matches.slice(start, start + BRAND_PAGE_SIZE).map(card),
    total: matches.length,
    page,
    pageSize: BRAND_PAGE_SIZE,
  }
}

export async function getWatchPage(brandHandle: string, handle: string): Promise<WatchPage | null> {
  const b = activeBrand(brandHandle)
  const w = activeWatchesOf(brandHandle).find((x) => x.handle === handle)
  if (!b || !w) return null
  const { status: _status, updatedAt: _updatedAt, photos, ...watch } = w
  return {
    brand: summary(b),
    watch: { ...watch, photo: watch.photo ? { ...watch.photo } : null },
    photos: photos.map((p) => ({ ...p })),
    otherVersions: w.modelKey
      ? activeWatchesOf(brandHandle)
          .filter((x) => x.modelKey === w.modelKey && x.handle !== w.handle)
          .map(card)
      : [],
    marketNote: SAMPLE_MARKET_NOTES[handle] ? { ...SAMPLE_MARKET_NOTES[handle], sources: [...SAMPLE_MARKET_NOTES[handle].sources] } : null,
    valueHistory: (SAMPLE_VALUE_HISTORY[handle] ?? []).map((p) => ({ ...p })),
  }
}

export async function redirectFor(kind: 'brand' | 'watch', from: string): Promise<RedirectRow | null> {
  const row = SAMPLE_REDIRECTS.find((r) => r.kind === kind && r.from === from)
  return row ? { ...row } : null
}

export async function getSitemapEntries(): Promise<SitemapEntries> {
  const brands = activeBrands()
  return {
    brands: brands.map(({ handle, updatedAt }) => ({ handle, updatedAt })),
    watches: brands.flatMap((b) =>
      activeWatchesOf(b.handle).map(({ brandHandle, handle, updatedAt }) => ({ brandHandle, handle, updatedAt })),
    ),
  }
}

/** B-6.9 (PUB-14): up to three watch pages for the compare table, in pick order (loadCompare, domain rules). */
export async function getCompareWatches(picks: readonly ComparePick[]): Promise<WatchPage[]> {
  return loadCompare(picks, getWatchPage)
}
