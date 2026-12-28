import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand, Watch } from '@/payload-types'

// AP-17 (26 December 2026): the brand page hides its Ladies or Men button when the brand has no watch marked that way.
// BrandPage.audiences tells the page, for the whole brand, whatever the search or filter in use.
// Test values for the disposable test database only.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => undefined,
}))
const { getBrandPage } = await import('@/server/queries')

const payload = await getPayload({ config })

const brand = async (handle: string) =>
  (await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status: 'active' } as Brand })).id
const watch = async (handle: string, brandId: number, audience: Watch['audience'], status: Watch['status'] = 'active') =>
  payload.create({
    collection: 'watches',
    data: { handle, brand: brandId, title: `Title ${handle}`, sourceUrl: 'https://example.com/w', audience, status } as Watch,
  })

beforeAll(async () => {
  const both = await brand('aud-both')
  await watch('aud-both-men', both, 'men')
  await watch('aud-both-ladies', both, 'ladies')

  const menOnly = await brand('aud-men')
  await watch('aud-men-active', menOnly, 'men')
  await watch('aud-men-unisex', menOnly, 'unisex')
  await watch('aud-men-ladies-draft', menOnly, 'ladies', 'draft')
  await watch('aud-men-ladies-archived', menOnly, 'ladies', 'archived')

  const neither = await brand('aud-neither')
  await watch('aud-neither-unisex', neither, 'unisex')
  await watch('aud-neither-unspecified', neither, 'unspecified')

  await brand('aud-empty')
})

describe('which of the Ladies and Men buttons a brand page has', () => {
  it('a brand with both kinds has both, in the order of the buttons', async () => {
    expect((await getBrandPage('aud-both'))?.audiences).toEqual(['ladies', 'men'])
  })

  it('a draft or archived watch, or another brand’s watch, does not bring a button back', async () => {
    expect((await getBrandPage('aud-men'))?.audiences).toEqual(['men'])
  })

  it('unisex and unspecified watches belong to neither button, and a brand with no watch has none', async () => {
    expect((await getBrandPage('aud-neither'))?.audiences).toEqual([])
    expect((await getBrandPage('aud-empty'))?.audiences).toEqual([])
  })

  it.each([
    ['a search that finds nothing', { search: 'zzz' }, 0],
    ['the Men filter', { audience: 'men' as const }, 1],
    ['a collection the brand does not have', { collection: 'no-such-collection' }, 0],
    ['a page past the end', { page: 99 }, 2],
  ])('the buttons stay the same with %s', async (_name, query, total) => {
    const page = await getBrandPage('aud-both', query)
    expect(page?.total).toBe(total)
    expect(page?.audiences).toEqual(['ladies', 'men'])
  })
})
