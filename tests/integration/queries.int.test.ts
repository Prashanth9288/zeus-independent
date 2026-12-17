import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-2.3 (PRD PUB-3, contracts C7, C11, C13): the real page-data functions on the test database. Next's cache is not
// running in a test, so next/cache is replaced: unstable_cache calls straight through and records its tags, and
// revalidateTag records what a save purged. Test values for the disposable test database only.
const cache = vi.hoisted(() => ({ purged: [] as string[], wrapped: [] as { keys: string[]; tags: string[] }[] }))
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown, keys: string[] = [], options: { tags?: string[] } = {}) =>
    (...args: unknown[]) => {
      cache.wrapped.push({ keys, tags: options.tags ?? [] })
      return fn(...args)
    },
  revalidateTag: (tag: string) => {
    cache.purged.push(tag)
  },
}))

const { getBrandPage, getHub, getSitemapEntries, getWatchPage, redirectFor } = await import('@/server/queries')

const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })
type Actor = User & { collection: 'users' }
let owner: Actor
const source = 'https://example.com/w'
const ids = {} as Record<string, number>

const brand = async (handle: string, status: 'active' | 'draft', extra: Partial<Brand> = {}) =>
  (ids[handle] = (await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status, ...extra } as Brand })).id)
const watch = async (handle: string, brandHandle: string, status: 'active' | 'draft' | 'archived', extra: Partial<Watch> = {}) =>
  (ids[handle] = (
    await payload.create({
      collection: 'watches',
      data: { handle, brand: ids[brandHandle], title: `Title ${handle}`, sourceUrl: source, status, ...extra } as Watch,
    })
  ).id)
// Photos go straight into the table: a new photo link would otherwise be checked against Shopify over the network.
const photo = async (watchHandle: string, brandHandle: string, url: string, permission: string, position: number) =>
  (
    await payload.db.create({
      collection: 'images',
      data: { watch: ids[watchHandle], brand: ids[brandHandle], url, permission, position, credit: 'Brand archive', sourceUrl: 'https://example.com/photo', alt: 'A photo', fillFrame: false },
    })
  ).id as number

const visible = 'https://cdn.shopify.com/s/files/1/0001/visible.jpg'
const second = 'https://cdn.shopify.com/s/files/1/0001/second.jpg'
const removed = 'https://cdn.shopify.com/s/files/1/0001/removed.jpg'
const notCleared = 'https://cdn.shopify.com/s/files/1/0001/not-cleared.jpg'
let removedPhotoId: number

beforeAll(async () => {
  const made = await payload.create({ collection: 'users', data: { email: 'owner-queries@example.test', password: PASSWORD, role: 'owner' } })
  owner = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }

  await brand('q-atelier', 'active', { country: 'Switzerland', tier: 'independent', story: 'A story', website: 'https://example.com', instagramHandle: 'qatelier' })
  await brand('q-quiet', 'draft')
  ids['q-heritage'] = (await payload.create({ collection: 'watch-collections', data: { brand: ids['q-atelier'], name: 'Heritage', handle: 'q-heritage' } })).id

  await watch('q-one', 'q-atelier', 'active', { reference: 'REF-1', modelKey: 'model-a', watchCollection: ids['q-heritage'], audience: 'men' })
  await watch('q-two', 'q-atelier', 'active', { reference: 'REF-2', modelKey: 'model-a' })
  await watch('q-draft', 'q-atelier', 'draft', { reference: 'REF-D', modelKey: 'model-a' })
  await watch('q-archived', 'q-atelier', 'archived', { reference: 'REF-X' })
  await watch('q-hidden', 'q-quiet', 'draft')

  await photo('q-one', 'q-atelier', second, 'public_credited', 2)
  await photo('q-one', 'q-atelier', visible, 'cleared', 1)
  removedPhotoId = await photo('q-one', 'q-atelier', removed, 'removed_on_request', 0)
  await photo('q-one', 'q-atelier', notCleared, 'not_cleared', 0)
})

beforeEach(() => {
  cache.purged.length = 0
  cache.wrapped.length = 0
})

describe('active records only', () => {
  it('the hub lists only active brands, with their active watch count', async () => {
    const hub = await getHub()
    expect(hub.brands).toEqual([{ handle: 'q-atelier', name: 'Name of q-atelier', country: 'Switzerland', tier: 'independent', referenceCount: 2 }])
  })

  it('a draft or unknown brand has no page', async () => {
    expect(await getBrandPage('q-quiet')).toBeNull()
    expect(await getBrandPage('no-such-brand')).toBeNull()
  })

  it('the brand page holds only its active watches, its collections and its summary', async () => {
    const page = await getBrandPage('q-atelier')
    expect(page?.items.map((w) => w.handle).sort()).toEqual(['q-one', 'q-two'])
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 24, collections: [{ handle: 'q-heritage', name: 'Heritage' }] })
    expect(page?.brand).toMatchObject({ handle: 'q-atelier', story: 'A story', website: 'https://example.com', instagramHandle: 'qatelier', referenceCount: 2 })
    const one = page?.items.find((w) => w.handle === 'q-one')
    expect(one).toMatchObject({ brandHandle: 'q-atelier', brandName: 'Name of q-atelier', reference: 'REF-1', collectionHandle: 'q-heritage', audience: 'men' })
  })

  it('a draft or archived watch, or a watch asked for under another brand, has no page', async () => {
    expect(await getWatchPage('q-atelier', 'q-draft')).toBeNull()
    expect(await getWatchPage('q-atelier', 'q-archived')).toBeNull()
    expect(await getWatchPage('q-quiet', 'q-hidden')).toBeNull()
    expect(await getWatchPage('q-quiet', 'q-one')).toBeNull()
  })

  it('a watch page has its brand, its details and only its active other versions', async () => {
    const page = await getWatchPage('q-atelier', 'q-one')
    expect(page?.brand.handle).toBe('q-atelier')
    expect(page?.watch).toMatchObject({ handle: 'q-one', title: 'Title q-one', reference: 'REF-1', modelKey: 'model-a' })
    expect(page?.otherVersions.map((w) => w.handle)).toEqual(['q-two'])
  })

  it('the sitemap lists only active brands and their active watches, with ISO dates', async () => {
    const entries = await getSitemapEntries()
    expect(entries.brands.map((b) => b.handle)).toEqual(['q-atelier'])
    expect(entries.watches.map((w) => `${w.brandHandle}/${w.handle}`).sort()).toEqual(['q-atelier/q-one', 'q-atelier/q-two'])
    for (const row of [...entries.brands, ...entries.watches]) expect(new Date(row.updatedAt).toISOString()).toBe(row.updatedAt)
  })
})

describe('photos (rule R9)', () => {
  it('a taken-down or uncleared photo never comes back; the rest come in position order', async () => {
    const page = await getWatchPage('q-atelier', 'q-one')
    expect(page?.photos.map((p) => p.url)).toEqual([visible, second])
    expect(page?.watch.photo?.url).toBe(visible)
    const card = (await getBrandPage('q-atelier'))?.items.find((w) => w.handle === 'q-one')
    expect(card?.photo?.url).toBe(visible)
    const text = JSON.stringify([page, await getBrandPage('q-atelier')])
    expect(text).not.toContain(removed)
    expect(text).not.toContain(notCleared)
  })

  it('a watch with no visible photo has none', async () => {
    expect((await getWatchPage('q-atelier', 'q-two'))?.photos).toEqual([])
    expect((await getWatchPage('q-atelier', 'q-two'))?.watch.photo).toBeNull()
  })
})

describe('market note and yearly prices on the watch page (B-2.6)', () => {
  it('a watch with none has no note and no yearly prices', async () => {
    const page = await getWatchPage('q-atelier', 'q-two')
    expect(page?.marketNote ?? null).toBeNull()
    expect(page?.valueHistory ?? []).toEqual([])
  })

  it('shows the latest market note, shaped for the page, and exactly the stored yearly prices in year order', async () => {
    const note = (date: string, low: number) =>
      payload.create({
        collection: 'market-notes',
        data: { watch: ids['q-two'], lowUsd: low, highUsd: low + 1000, date, basis: 'dealer_listings', sources: ['https://example.com/n'], position: 'around', scope: 'model' },
      })
    await note('2026-11-01', 5000)
    await note('2026-12-02', 7000)
    for (const [year, usd] of [[2025, 900], [2021, 500], [2023, 700]] as const)
      await payload.create({ collection: 'value-history', data: { watch: ids['q-two'], year, usd, source: 'https://example.com/v' } })
    const page = await getWatchPage('q-atelier', 'q-two')
    expect(page?.marketNote).toEqual({
      lowUsd: 7000,
      highUsd: 8000,
      date: '2026-12-02',
      basis: 'dealer_listings',
      sources: ['https://example.com/n'],
      position: 'around',
      scope: 'model',
    })
    expect(page?.valueHistory).toEqual([
      { year: 2021, usd: 500 },
      { year: 2023, usd: 700 },
      { year: 2025, usd: 900 },
    ])
  })

  it('a new market note or yearly price purges that watch page', async () => {
    cache.purged.length = 0
    await payload.create({
      collection: 'market-notes',
      data: { watch: ids['q-two'], lowUsd: 1, highUsd: 2, date: '2026-12-03', basis: 'mixed', sources: ['https://example.com/n2'] },
    })
    expect(cache.purged).toContain('zi:watch:q-atelier/q-two')
    cache.purged.length = 0
    await payload.create({ collection: 'value-history', data: { watch: ids['q-two'], year: 2026, usd: 950, source: 'https://example.com/v2' } })
    expect(cache.purged).toContain('zi:watch:q-atelier/q-two')
  })

  it('no brand has a stock address in the page data yet (the store address of a collection is not defined)', async () => {
    expect((await getWatchPage('q-atelier', 'q-two'))?.brand.stockUrl ?? null).toBeNull()
  })
})

describe('cache tags and purge (contract C13)', () => {
  it('each page-data function is cached under its tags', async () => {
    await getHub()
    await getBrandPage('q-atelier', { page: 1 })
    await getWatchPage('q-atelier', 'q-one')
    await getSitemapEntries()
    await redirectFor('brand', 'nothing')
    const tags = cache.wrapped.map((w) => w.tags)
    expect(tags).toContainEqual(['zi:hub'])
    expect(tags).toContainEqual(['zi:brand:q-atelier'])
    expect(tags).toContainEqual(['zi:brand:q-atelier', 'zi:watch:q-atelier/q-one'])
    expect(tags).toContainEqual(['zi:sitemap'])
    expect(tags).toContainEqual(['zi:redirects'])
  })

  it('a brand edit purges the brand, the hub and the sitemap', async () => {
    await payload.update({ collection: 'brands', id: ids['q-atelier'], data: { story: 'New story' }, user: owner, overrideAccess: false })
    expect(cache.purged).toEqual(expect.arrayContaining(['zi:brand:q-atelier', 'zi:hub', 'zi:sitemap']))
  })

  it('a watch edit purges the watch, its brand, the hub and the sitemap', async () => {
    await payload.update({ collection: 'watches', id: ids['q-two'], data: { subtitle: 'Edited' }, user: owner, overrideAccess: false })
    expect(cache.purged).toEqual(expect.arrayContaining(['zi:watch:q-atelier/q-two', 'zi:brand:q-atelier', 'zi:hub', 'zi:sitemap']))
  })

  it('a photo take-down purges the watch page and its brand page', async () => {
    const visibleId = (await payload.find({ collection: 'images', where: { url: { equals: visible } }, depth: 0 })).docs[0].id
    await payload.update({ collection: 'images', id: visibleId, data: { permission: 'removed_on_request' }, user: owner, overrideAccess: false })
    expect(cache.purged).toEqual(expect.arrayContaining(['zi:watch:q-atelier/q-one', 'zi:brand:q-atelier']))
    expect((await getWatchPage('q-atelier', 'q-one'))?.photos.map((p) => p.url)).toEqual([second])
    expect(removedPhotoId).toBeGreaterThan(0)
  })

  it('a save that purges nothing it does not own: a lead does not touch the page cache', async () => {
    await payload.create({ collection: 'leads', data: { type: 'enquiry', code: 'ZI-q-one', watch: ids['q-one'], brand: ids['q-atelier'] } })
    expect(cache.purged).toEqual([])
  })
})

describe('old addresses (contract C11)', () => {
  it('a renamed brand: the old handle redirects to the new one, which has the page', async () => {
    await payload.update({ collection: 'brands', id: ids['q-atelier'], data: { handle: 'q-atelier-renamed' }, user: owner, overrideAccess: false })
    expect(await redirectFor('brand', 'q-atelier')).toEqual({ kind: 'brand', from: 'q-atelier', to: 'q-atelier-renamed' })
    expect(await getBrandPage('q-atelier')).toBeNull()
    expect((await getBrandPage('q-atelier-renamed'))?.total).toBe(2)
    expect(cache.purged).toEqual(expect.arrayContaining(['zi:brand:q-atelier', 'zi:brand:q-atelier-renamed', 'zi:redirects']))
  })

  it('a renamed watch: the old handle redirects to the new one', async () => {
    await payload.update({ collection: 'watches', id: ids['q-one'], data: { handle: 'q-one-renamed' }, user: owner, overrideAccess: false })
    expect(await redirectFor('watch', 'q-one')).toEqual({ kind: 'watch', from: 'q-one', to: 'q-one-renamed' })
    expect(await getWatchPage('q-atelier-renamed', 'q-one-renamed')).not.toBeNull()
  })

  it('an address that never moved has no redirect', async () => {
    expect(await redirectFor('watch', 'never-existed')).toBeNull()
  })
})
