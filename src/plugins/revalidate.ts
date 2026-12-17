import { revalidateTag } from 'next/cache'
import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, CollectionConfig, Plugin, PayloadRequest } from 'payload'

import { tagsForChange, type Change } from '../server/queries/cache-tags'

// B-2.3 (contract C13): after a brand, collection, watch, photo, market note, yearly price (B-2.6) or redirect is saved or deleted, purge the cache tags
// of every page that shows it (src/server/queries/cache-tags.ts), so the change shows at once. A cached answer is in
// any case read again after CACHE_SECONDS (5 minutes), so a save that cannot purge (a script outside the web server,
// such as the importer, whose process holds no page cache) still shows within 5 minutes.
// Added as a plugin, like the audit log: no collection file is edited.

type Doc = Record<string, unknown> | null | undefined
type Id = number | string
const WATCHED = ['brands', 'watch-collections', 'watches', 'images', 'market-notes', 'value-history', 'redirects'] as const
type Watched = (typeof WATCHED)[number]

const idOf = (value: unknown): Id | null => {
  if (typeof value === 'number' || typeof value === 'string') return value
  if (value && typeof value === 'object' && 'id' in value) return (value as { id: Id }).id
  return null
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** One record's field, read in the save's own request (same transaction), or nothing if it is gone. */
async function lookup(req: PayloadRequest, collection: 'brands' | 'watches', id: Id | null): Promise<Doc> {
  if (id === null) return null
  try {
    return (await req.payload.findByID({ collection, id, depth: 0, req, overrideAccess: true, disableErrors: true })) as Doc
  } catch {
    return null
  }
}

async function brandHandle(req: PayloadRequest, brand: unknown): Promise<string> {
  if (brand && typeof brand === 'object' && 'handle' in brand) return text((brand as { handle: unknown }).handle)
  return text((await lookup(req, 'brands', idOf(brand)))?.handle)
}

/** What changed, as handles, for the record before and after the save (either may be missing). */
async function changeFor(slug: Watched, req: PayloadRequest, docs: Doc[]): Promise<Change> {
  const present = docs.filter((d): d is Record<string, unknown> => !!d)
  switch (slug) {
    case 'brands':
      return { table: 'brands', brandHandles: present.map((d) => text(d.handle)) }
    case 'watch-collections':
      return { table: 'watch-collections', brandHandles: await Promise.all(present.map((d) => brandHandle(req, d.brand))) }
    case 'watches':
      return {
        table: 'watches',
        watches: await Promise.all(present.map(async (d) => ({ brandHandle: await brandHandle(req, d.brand), handle: text(d.handle) }))),
      }
    case 'images':
    case 'market-notes':
    case 'value-history':
      return {
        table: slug,
        watches: await Promise.all(
          present.map(async (d) => {
            const watch = await lookup(req, 'watches', idOf(d.watch))
            return { brandHandle: await brandHandle(req, watch?.brand ?? d.brand), handle: text(watch?.handle) }
          }),
        ),
      }
    case 'redirects':
      return { table: 'redirects' }
  }
}

/**
 * Purge now. Outside the web server (a script, a test) there is no page cache in this process and Next refuses the
 * call; that is not an error for the save, so it is skipped and the 5-minute limit applies.
 */
function purge(tags: string[]): void {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 })
    } catch {
      // No Next request here (script or test): nothing in this process to purge.
    }
  }
}

const afterChange =
  (slug: Watched): CollectionAfterChangeHook =>
  async ({ doc, previousDoc, req }) => {
    purge(tagsForChange(await changeFor(slug, req, [previousDoc, doc])))
    return doc
  }

const afterDelete =
  (slug: Watched): CollectionAfterDeleteHook =>
  async ({ doc, req }) => {
    purge(tagsForChange(await changeFor(slug, req, [doc])))
    return doc
  }

const withPurge = (collection: CollectionConfig): CollectionConfig => {
  const slug = collection.slug as Watched
  if (!WATCHED.includes(slug)) return collection
  return {
    ...collection,
    hooks: {
      ...collection.hooks,
      afterChange: [...(collection.hooks?.afterChange ?? []), afterChange(slug)],
      afterDelete: [...(collection.hooks?.afterDelete ?? []), afterDelete(slug)],
    },
  }
}

export const revalidatePlugin: Plugin = (config) => ({ ...config, collections: (config.collections ?? []).map(withPurge) })
