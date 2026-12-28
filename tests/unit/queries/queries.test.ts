import { describe, expect, it } from 'vitest'

import { getBrandPage, getHub } from '@/server/queries'
import {
  BRAND_TAG_PREFIX,
  brandTag,
  CACHE_SECONDS,
  HUB_TAG,
  REDIRECTS_TAG,
  SITEMAP_TAG,
  tagsForChange,
  watchTag,
} from '@/server/queries/cache-tags'
import { cleanBrandPageQuery, likeLiteral, MAX_PAGE, normaliseSearch, pageNumber, visiblePhotos } from '@/server/queries/shape'

// B-2.3 (PRD PUB-3, contract C13): the pure parts of the real page-data layer. The database parts are proved in
// tests/integration/queries.int.test.ts and brand-search.int.test.ts.

describe('unit tests run without a database', () => {
  it('in the unit project, @/server/queries is the sample stand-in (Person A’s page tests keep their sample data)', async () => {
    expect((await getHub()).brands.map((b) => b.handle)).toEqual(['sample-atelier', 'sample-maison'])
    expect((await getBrandPage('sample-atelier'))?.total).toBe(30)
  })
})

describe('cache tags (contract C13)', () => {
  it('names every tag the same way', () => {
    expect(HUB_TAG).toBe('zi:hub')
    expect(SITEMAP_TAG).toBe('zi:sitemap')
    expect(REDIRECTS_TAG).toBe('zi:redirects')
    expect(BRAND_TAG_PREFIX).toBe('zi:brand:')
    expect(brandTag('sample-atelier')).toBe('zi:brand:sample-atelier')
    expect(watchTag('sample-atelier', 'sample-atelier-001')).toBe('zi:watch:sample-atelier/sample-atelier-001')
  })

  it('a change shows within 5 minutes even if no purge arrives', () => {
    expect(CACHE_SECONDS).toBe(300)
  })

  it('a brand edit purges the hub, the sitemap and the brand (which holds its watch pages too)', () => {
    expect(tagsForChange({ table: 'brands', brandHandles: ['a'] })).toEqual(['zi:brand:a', 'zi:hub', 'zi:sitemap'])
  })

  it('a renamed brand purges its old and new handle', () => {
    expect(tagsForChange({ table: 'brands', brandHandles: ['old', 'new'] })).toEqual([
      'zi:brand:new',
      'zi:brand:old',
      'zi:hub',
      'zi:sitemap',
    ])
  })

  it('a watch edit purges the watch, its brand page, the hub (counts) and the sitemap', () => {
    expect(tagsForChange({ table: 'watches', watches: [{ brandHandle: 'a', handle: 'w' }] })).toEqual([
      'zi:brand:a',
      'zi:hub',
      'zi:sitemap',
      'zi:watch:a/w',
    ])
  })

  it('a watch moved to another brand or renamed purges both places', () => {
    const tags = tagsForChange({
      table: 'watches',
      watches: [
        { brandHandle: 'a', handle: 'w' },
        { brandHandle: 'b', handle: 'w2' },
      ],
    })
    expect(tags).toEqual(['zi:brand:a', 'zi:brand:b', 'zi:hub', 'zi:sitemap', 'zi:watch:a/w', 'zi:watch:b/w2'])
  })

  it('a photo take-down purges the watch page and its brand page (the card photo)', () => {
    expect(tagsForChange({ table: 'images', watches: [{ brandHandle: 'a', handle: 'w' }] })).toEqual([
      'zi:brand:a',
      'zi:watch:a/w',
    ])
  })

  it('a market note purges its watch page and its brand page (the card shows it, A-2.4); a yearly price only its watch page (B-2.6)', () => {
    expect(tagsForChange({ table: 'market-notes', watches: [{ brandHandle: 'a', handle: 'w' }] })).toEqual(['zi:brand:a', 'zi:watch:a/w'])
    expect(tagsForChange({ table: 'value-history', watches: [{ brandHandle: 'a', handle: 'w' }] })).toEqual(['zi:watch:a/w'])
  })

  it('a collection edit purges its brand page; a redirect edit purges the redirects', () => {
    expect(tagsForChange({ table: 'watch-collections', brandHandles: ['a'] })).toEqual(['zi:brand:a'])
    expect(tagsForChange({ table: 'redirects' })).toEqual(['zi:redirects'])
  })

  it('never lists a tag twice and skips empty handles', () => {
    expect(tagsForChange({ table: 'brands', brandHandles: ['a', 'a', ''] })).toEqual(['zi:brand:a', 'zi:hub', 'zi:sitemap'])
    expect(tagsForChange({ table: 'images', watches: [{ brandHandle: '', handle: 'w' }] })).toEqual([])
  })
})

describe('page numbers and search text', () => {
  it.each([
    [undefined, 1],
    [Number.NaN, 1],
    [0, 1],
    [-3, 1],
    [1, 1],
    [2.7, 2],
    [Number.POSITIVE_INFINITY, 1],
  ])('page %s reads as %s', (input, expected) => {
    expect(pageNumber(input)).toBe(expected)
  })

  it.each([1e20, Number.MAX_SAFE_INTEGER, MAX_PAGE + 1])('a page past the last possible one (%s) reads as the cap, never a number the database cannot hold', (input) => {
    expect(MAX_PAGE).toBe(10_000)
    expect(pageNumber(input)).toBe(MAX_PAGE)
  })

  it('search text is trimmed, its spaces collapsed, and empty text means no search', () => {
    expect(normaliseSearch('  Aqua   scaphe ')).toBe('Aqua scaphe')
    expect(normaliseSearch('   ')).toBeUndefined()
    expect(normaliseSearch(undefined)).toBeUndefined()
  })

  it('search text is cut to 100 characters', () => {
    expect(normaliseSearch('x'.repeat(500))).toHaveLength(100)
  })
})

describe('the brand-page query as sent from an address', () => {
  it('keeps the known filter values', () => {
    expect(cleanBrandPageQuery({ search: ' x ', collection: 'sport', audience: 'ladies', production: 'discontinued', page: 2 })).toEqual({
      search: 'x',
      collection: 'sport',
      audience: 'ladies',
      production: 'discontinued',
      page: 2,
    })
  })

  it('drops an unknown audience, production or collection value instead of sending it to the database', () => {
    const bad = { audience: 'x', production: 'y', collection: 'Not A Handle!' } as unknown as Parameters<typeof cleanBrandPageQuery>[0]
    expect(cleanBrandPageQuery(bad)).toEqual({ search: undefined, collection: undefined, audience: undefined, production: undefined, page: 1 })
  })
})

describe('likeLiteral', () => {
  it('makes % and _ (and the escape sign) match only themselves in a database text search', () => {
    expect(likeLiteral('50%_off\\x')).toBe('50\\%\\_off\\\\x')
    expect(likeLiteral('SR-0001')).toBe('SR-0001')
  })
})

describe('visiblePhotos (rule R9)', () => {
  const base = { url: 'https://cdn.shopify.com/s/files/a.jpg', alt: 'A', credit: 'Brand', sourceUrl: 'https://example.com/a', position: 0, fillFrame: false }

  it('returns only photos the page may show, in position order, shaped for the page', () => {
    const photos = visiblePhotos([
      { ...base, url: 'https://cdn.shopify.com/s/files/c.jpg', position: 2, permission: 'cleared' },
      { ...base, url: 'https://cdn.shopify.com/s/files/b.jpg', position: 1, permission: 'public_credited' },
      { ...base, url: 'https://cdn.shopify.com/s/files/gone.jpg', position: 0, permission: 'removed_on_request' },
      { ...base, url: 'https://cdn.shopify.com/s/files/nc.jpg', position: 0, permission: 'not_cleared' },
      { ...base, url: 'https://cdn.shopify.com/s/files/nocredit.jpg', position: 0, permission: 'cleared', credit: '' },
      { ...base, url: 'https://cdn.shopify.com/s/files/nolink.jpg', position: 0, permission: 'cleared', sourceUrl: 'a book' },
    ])
    expect(photos.map((p) => p.url)).toEqual(['https://cdn.shopify.com/s/files/b.jpg', 'https://cdn.shopify.com/s/files/c.jpg'])
    expect(photos[0]).toEqual({ ...base, url: 'https://cdn.shopify.com/s/files/b.jpg', position: 1 })
    expect(photos[0]).not.toHaveProperty('permission')
  })

  it('a missing alt or fillFrame reads as empty and off', () => {
    const [photo] = visiblePhotos([{ ...base, alt: null, fillFrame: null, permission: 'cleared' }])
    expect(photo).toMatchObject({ alt: '', fillFrame: false })
  })
})
