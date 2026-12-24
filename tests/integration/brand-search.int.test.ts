import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand } from '@/payload-types'

// B-2.3 (PRD PUB-3): the largest brand page. About 2,000 active references; the search runs inside the database
// over every reference of the brand, so a reference on the last page is found, and the first view is one small page.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => undefined,
}))
const { BRAND_PAGE_SIZE, getBrandPage, getWatchPage } = await import('@/server/queries')

const payload = await getPayload({ config })
const COUNT = 2000
const pad = (n: number) => String(n).padStart(4, '0')
let brandId: number

beforeAll(async () => {
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'search-atelier', name: 'Search Atelier', status: 'active' } as Brand })).id
  const sport = (await payload.create({ collection: 'watch-collections', data: { brand: brandId, name: 'Sport', handle: 'search-sport' } })).id
  // Straight into the table: 2,000 full saves (rules, audit, purge) would take minutes and prove nothing more here.
  const rows = Array.from({ length: COUNT }, (_, i) => {
    const n = i + 1
    return {
      handle: `search-${pad(n)}`,
      brand: brandId,
      title: `Piece ${pad(n)}`,
      reference: `SR-${pad(n)}`,
      status: 'active',
      sourceUrl: 'https://example.com/w',
      audience: n % 2 === 0 ? 'ladies' : 'men',
      productionStatus: n % 3 === 0 ? 'discontinued' : 'in_production',
      ...(n > 1990 ? { watchCollection: sport } : {}),
    }
  })
  for (let i = 0; i < rows.length; i += 100) {
    await Promise.all(rows.slice(i, i + 100).map((data) => payload.db.create({ collection: 'watches', data })))
  }
  await payload.db.create({ collection: 'watches', data: { handle: 'search-draft', brand: brandId, title: 'Piece DRAFT', reference: 'SR-HIDDEN', status: 'draft', sourceUrl: 'https://example.com/w' } })
  await payload.db.create({ collection: 'watches', data: { handle: 'search-archived', brand: brandId, title: 'Piece ARCHIVED', reference: 'SR-GONE', status: 'archived', sourceUrl: 'https://example.com/w' } })
}, 600_000)

describe('a brand with 2,000 references', () => {
  it('the first view is one page of cards, with the full count', async () => {
    const page = await getBrandPage('search-atelier')
    expect(page?.items).toHaveLength(BRAND_PAGE_SIZE)
    expect(page).toMatchObject({ total: COUNT, page: 1, pageSize: BRAND_PAGE_SIZE })
  })

  it('a reference that sits on the last page is found by search', async () => {
    const last = Math.ceil(COUNT / BRAND_PAGE_SIZE)
    const lastPage = await getBrandPage('search-atelier', { page: last })
    expect(lastPage?.items.map((w) => w.reference)).toContain(`SR-${pad(COUNT)}`)
    const found = await getBrandPage('search-atelier', { search: `SR-${pad(COUNT)}` })
    expect(found?.total).toBe(1)
    expect(found?.items.map((w) => w.reference)).toEqual([`SR-${pad(COUNT)}`])
  })

  it('search ignores case and also matches the title', async () => {
    expect((await getBrandPage('search-atelier', { search: 'sr-1999' }))?.items.map((w) => w.handle)).toEqual(['search-1999'])
    expect((await getBrandPage('search-atelier', { search: 'piece 0007' }))?.items.map((w) => w.handle)).toEqual(['search-0007'])
  })

  it('a draft or archived reference is never found', async () => {
    expect((await getBrandPage('search-atelier', { search: 'SR-HIDDEN' }))?.total).toBe(0)
    expect((await getBrandPage('search-atelier', { search: 'SR-GONE' }))?.total).toBe(0)
    expect((await getBrandPage('search-atelier', { search: 'Piece' }))?.total).toBe(COUNT)
  })

  it('the collection, audience and production filters run in the database too', async () => {
    expect((await getBrandPage('search-atelier', { collection: 'search-sport' }))?.total).toBe(10)
    expect((await getBrandPage('search-atelier', { audience: 'ladies' }))?.total).toBe(COUNT / 2)
    expect((await getBrandPage('search-atelier', { production: 'discontinued' }))?.total).toBe(Math.floor(COUNT / 3))
    expect((await getBrandPage('search-atelier', { collection: 'no-such-collection' }))?.total).toBe(0)
  })

  it('a page past the end is empty, not an error, and keeps the count', async () => {
    const page = await getBrandPage('search-atelier', { page: 999 })
    expect(page).toMatchObject({ items: [], total: COUNT, page: 999 })
  })

  it('a search for % or _ matches only that sign, not every reference', async () => {
    expect((await getBrandPage('search-atelier', { search: '%' }))?.total).toBe(0)
    expect((await getBrandPage('search-atelier', { search: '_' }))?.total).toBe(0)
    expect((await getBrandPage('search-atelier', { search: 'SR_2000' }))?.total).toBe(0)
  })

  it('an absurd page number, an unknown filter value or a handle that cannot exist gives an answer, not an error', async () => {
    expect(await getBrandPage('search-atelier', { page: 1e20 })).toMatchObject({ items: [], total: COUNT, page: 10_000 })
    const anyValue = (v: string) => v as never
    expect((await getBrandPage('search-atelier', { audience: anyValue('x'), production: anyValue('y') }))?.total).toBe(COUNT)
    expect(await getBrandPage('Search Atelier!')).toBeNull()
    expect(await getWatchPage('search-atelier', '../etc')).toBeNull()
  })

  it('one page answers quickly (far inside the Shopify proxy’s ten seconds)', async () => {
    const started = performance.now()
    await getBrandPage('search-atelier', { page: 42, search: 'SR-1' })
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
