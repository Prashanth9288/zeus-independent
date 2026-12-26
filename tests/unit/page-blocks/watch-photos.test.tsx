// @vitest-environment jsdom
// B-2.10 (section 9 "Images", check G2.4): the watch page's photos. Each has a width and height (so nothing moves when
// it arrives), resized copies from the Shopify CDN with a sizes hint (WebP or AVIF from the CDN), the first one loaded
// at once as the page's main content and every later one only when it comes near the screen. Made-up data only.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const { WatchDetail } = await import('@/features/watch-detail')

const photo = (n: number, url = `https://cdn.shopify.com/s/files/sample/${n}.jpg`) => ({
  url,
  alt: `Sample Atelier Heritage, view ${n}`,
  credit: 'Sample Atelier archive',
  sourceUrl: `https://example.com/photos/${n}`,
  position: n,
  fillFrame: false,
})

function page(photos: ReturnType<typeof photo>[]): WatchPage {
  return {
    brand: {
      handle: 'sample-atelier',
      name: 'Sample Atelier',
      country: 'Switzerland',
      tier: 'Independent',
      story: null,
      website: null,
      instagramHandle: null,
      seoTitle: null,
      seoDescription: null,
      referenceCount: 1,
    },
    watch: { handle: 'sample-atelier-001', brandHandle: 'sample-atelier', brandName: 'Sample Atelier', title: 'Heritage' },
    photos,
    otherVersions: [],
    marketNote: null,
    valueHistory: [],
  } as unknown as WatchPage
}

const images = (photos: ReturnType<typeof photo>[]) => [...render(<WatchDetail page={page(photos)} />).container.querySelectorAll('img')]

afterEach(cleanup)

describe('watch page photos (B-2.10)', () => {
  it('every photo has a width and a height, so the page does not jump when it arrives', () => {
    for (const img of images([photo(1), photo(2), photo(3)])) {
      expect(Number(img.getAttribute('width'))).toBeGreaterThan(0)
      expect(Number(img.getAttribute('height'))).toBeGreaterThan(0)
    }
  })

  it('a photo is never drawn wider than the 42rem the sizes hint promises (the full page has no column of its own)', () => {
    for (const img of images([photo(1), photo(2)])) {
      expect(img.style.maxWidth).toBe('42rem')
      expect(img.getAttribute('sizes')).toContain('42rem')
    }
  })

  it('the first photo loads at once and first; every later one only near the screen', () => {
    const [first, ...rest] = images([photo(1), photo(2), photo(3)])
    expect(first!.getAttribute('loading')).not.toBe('lazy')
    expect(first!.getAttribute('fetchpriority')).toBe('high')
    expect(rest).toHaveLength(2)
    for (const img of rest) {
      expect(img.getAttribute('loading')).toBe('lazy')
      expect(img.getAttribute('fetchpriority')).not.toBe('high')
    }
  })

  it('a Shopify photo comes in resized copies with a sizes hint; its own address is only the fallback', () => {
    const [img] = images([photo(1)])
    expect(img!.getAttribute('src')).toBe(photo(1).url)
    const widths = img!
      .getAttribute('srcset')!
      .split(',')
      .map((entry) => entry.trim().split(' '))
    expect(widths.length).toBeGreaterThanOrEqual(3)
    for (const [url, width] of widths) {
      expect(width).toMatch(/^\d+w$/)
      expect(new URL(url!).searchParams.get('width')).toBe(width!.slice(0, -1))
    }
    expect(img!.getAttribute('sizes')).toBeTruthy()
  })

  it('a photo from anywhere else keeps its own address and gets no resized copies', () => {
    const [img] = images([photo(1, 'https://images.example.com/one.jpg')])
    expect(img!.getAttribute('src')).toBe('https://images.example.com/one.jpg')
    expect(img!.getAttribute('srcset')).toBeNull()
    expect(Number(img!.getAttribute('width'))).toBeGreaterThan(0)
  })

  it('only an https address on cdn.shopify.com gets resized copies', () => {
    for (const url of ['http://cdn.shopify.com/s/files/sample/1.jpg', 'javascript://cdn.shopify.com/%0aalert(1)']) {
      const [img] = images([photo(1, url)])
      expect(img!.getAttribute('srcset'), url).toBeNull()
    }
  })

  it('an address that cannot be read is kept as it is', () => {
    const [img] = images([photo(1, 'not a url')])
    expect(img!.getAttribute('src')).toBe('not a url')
    expect(img!.getAttribute('srcset')).toBeNull()
  })
})
