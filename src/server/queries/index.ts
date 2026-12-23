// Contract C7: the page-data functions. Pages read data only through these (never the database directly).
// B-2.3: the real queries (src/server/queries/read.ts: active records only, photos only when rule R9 allows), each
// cached by Next under the tags of contract C13 (cache-tags.ts) for at most CACHE_SECONDS, and purged at once by
// src/plugins/revalidate.ts after a save. The names and shapes never change; the B-1.4 sample stand-ins are in
// stand-ins.ts (the unit tests, which run without a database, use them).
import config from '@payload-config'
import { unstable_cache } from 'next/cache'
import { getPayload } from 'payload'

import { type ComparePick, loadCompare } from '../../domain/rules/compare'
import { isValidHandle } from '../../domain/rules/handle'
import { findRedirect } from '../redirects'
import { brandTag, CACHE_SECONDS, HUB_TAG, REDIRECTS_TAG, SITEMAP_TAG, watchTag } from './cache-tags'
import { readBrandPage, readHub, readSitemap, readWatchPage } from './read'
import { BRAND_PAGE_SIZE, cleanBrandPageQuery } from './shape'
import type { BrandPage, BrandPageQuery, Hub, RedirectRow, SitemapEntries, WatchPage } from './types'

export type * from './types'
export { BRAND_PAGE_SIZE }

const database = () => getPayload({ config })
const cached = <T>(read: () => Promise<T>, key: string[], tags: string[]) =>
  unstable_cache(read, ['zi', ...key], { tags, revalidate: CACHE_SECONDS })()

export async function getHub(): Promise<Hub> {
  return cached(async () => readHub(await database()), ['hub'], [HUB_TAG])
}

export async function getBrandPage(handle: string, query: BrandPageQuery = {}): Promise<BrandPage | null> {
  // An address part that cannot be a handle has no page: answered before the database and the cache.
  if (!isValidHandle(handle)) return null
  // The cache key holds the query as it will be used (unknown filter values dropped), so "  x " and "x" share one entry.
  const used = cleanBrandPageQuery(query)
  return cached(async () => readBrandPage(await database(), handle, used), ['brand', handle, JSON.stringify(used)], [brandTag(handle)])
}

export async function getWatchPage(brandHandle: string, handle: string): Promise<WatchPage | null> {
  if (!isValidHandle(brandHandle) || !isValidHandle(handle)) return null
  return cached(
    async () => readWatchPage(await database(), brandHandle, handle),
    ['watch', brandHandle, handle],
    [brandTag(brandHandle), watchTag(brandHandle, handle)],
  )
}

export async function redirectFor(kind: 'brand' | 'watch', from: string): Promise<RedirectRow | null> {
  return cached(async () => findRedirect(await database(), kind, from), ['redirect', kind, from], [REDIRECTS_TAG])
}

export async function getSitemapEntries(): Promise<SitemapEntries> {
  return cached(async () => readSitemap(await database()), ['sitemap'], [SITEMAP_TAG])
}

/** B-6.9 (PUB-14): up to three watch pages for the compare table, in pick order (loadCompare, domain rules). */
export async function getCompareWatches(picks: readonly ComparePick[]): Promise<WatchPage[]> {
  return loadCompare(picks, getWatchPage)
}
