// B-2.3 (contract C13, team/contracts/widgets.md): the cache tags of the page-data functions and the tags each kind
// of edit purges. Pure: no payload, no Next. src/server/queries/index.ts caches under these tags;
// src/plugins/revalidate.ts purges them after a save.

/** How long a cached answer may be served before it is read again, even if no purge arrives: 5 minutes. */
export const CACHE_SECONDS = 300

export const HUB_TAG = 'zi:hub'
export const SITEMAP_TAG = 'zi:sitemap'
export const REDIRECTS_TAG = 'zi:redirects'
export const BRAND_TAG_PREFIX = 'zi:brand:'
export const WATCH_TAG_PREFIX = 'zi:watch:'

/** A brand's page, and every watch page of that brand (they show the brand too). */
export const brandTag = (brandHandle: string): string => `${BRAND_TAG_PREFIX}${brandHandle}`
/** One watch page. */
export const watchTag = (brandHandle: string, handle: string): string => `${WATCH_TAG_PREFIX}${brandHandle}/${handle}`

type WatchPlace = { brandHandle: string; handle: string }

/** What a save changed, as handles: before and after, so a rename or a move purges both places. */
export type Change =
  | { table: 'brands'; brandHandles: string[] }
  | { table: 'watch-collections'; brandHandles: string[] }
  | { table: 'watches'; watches: WatchPlace[] }
  | { table: 'images'; watches: WatchPlace[] }
  | { table: 'market-notes'; watches: WatchPlace[] }
  | { table: 'value-history'; watches: WatchPlace[] }
  | { table: 'redirects' }

/**
 * The tags one save purges, sorted, each once:
 * - a brand: its page (with its watch pages), the hub (name, country, tier) and the sitemap;
 * - a collection: its brand's page (the filters);
 * - a watch: its page, its brand's page (the card and the count), the hub (the count) and the sitemap;
 * - a photo: its watch's page and its brand's page (the card photo);
 * - a market note: its watch's page and its brand's page (the card shows the estimate and the market chip, A-2.4);
 * - a yearly price: its watch's page only (B-2.6; no card shows it);
 * - a redirect: the redirects.
 */
export function tagsForChange(change: Change): string[] {
  const tags = new Set<string>()
  const brands = (handles: string[]) => handles.filter(Boolean).forEach((h) => tags.add(brandTag(h)))
  const watches = (places: WatchPlace[]) =>
    places
      .filter((p) => p.brandHandle && p.handle)
      .forEach((p) => {
        tags.add(brandTag(p.brandHandle))
        tags.add(watchTag(p.brandHandle, p.handle))
      })

  switch (change.table) {
    case 'brands':
      brands(change.brandHandles)
      if (tags.size > 0) tags.add(HUB_TAG).add(SITEMAP_TAG)
      break
    case 'watch-collections':
      brands(change.brandHandles)
      break
    case 'watches':
      watches(change.watches)
      if (tags.size > 0) tags.add(HUB_TAG).add(SITEMAP_TAG)
      break
    case 'images':
      watches(change.watches)
      break
    case 'market-notes':
      watches(change.watches)
      break
    case 'value-history':
      change.watches.filter((p) => p.brandHandle && p.handle).forEach((p) => tags.add(watchTag(p.brandHandle, p.handle)))
      break
    case 'redirects':
      tags.add(REDIRECTS_TAG)
      break
  }
  return [...tags].sort()
}
