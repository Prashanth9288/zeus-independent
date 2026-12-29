// @vitest-environment jsdom
// A-6.8 (PRD PUB-16): the language mechanism. Which languages there are is the owner's answer (AP-40) and none is chosen,
// so these tests add a made-up one ("qaa" is a code set aside for private use) whose words are the English ones with a
// mark in front. A word without the mark on such a page was written into a component instead of the strings files.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  permanentRedirect: () => {
    throw new Error('REDIRECT')
  },
}))
// Other people's blocks: Person B translates them in B-6.11.
vi.mock('@/features/enquiry', () => ({ SellButton: () => null }))
vi.mock('@/features/instagram-feed', () => ({ InstagramFeed: () => null }))
vi.mock('@/features/legal', () => ({
  LegalNotice: () => null,
  PhotoCredit: () => null,
  UnverifiedMarker: () => null,
  MODEL_SCOPE_LABEL: '¤ for the model',
}))

import LocalHubRoute, { dynamicParams, generateMetadata as localHubMetadata, generateStaticParams } from '@/app/(frontend)/[lang]/page'
import LocalBrandRoute, { generateMetadata as localBrandMetadata } from '@/app/(frontend)/[lang]/brands/[brand]/page'
import LocalLayout from '@/app/(frontend)/[lang]/layout'
import { generateMetadata as hubMetadata } from '@/app/(frontend)/page'
import { LanguageSwitch } from '@/components/ui/language-switch'
import { BrandGallery } from '@/features/brand-gallery'
import { BRAND_STRINGS } from '@/features/brand-gallery/strings'
import { CURRENCY_STRINGS } from '@/features/currency-switcher/strings'
import { Hub } from '@/features/hub'
import { HUB_STRINGS } from '@/features/hub/strings'
import { brandHead, brandPath, buildSitemap, hubHead, hubPath } from '@/lib/seo'
import { allLanguages, EXTRA_LANGUAGES } from '@/lib/seo/languages'
import { HEAD_STRINGS } from '@/lib/seo/strings'
import { getBrandPage, getHub, type BrandPage, type HubBrand } from '@/server/queries'

const BASE = 'https://example.com/apps/zi'
const options = { base: BASE, indexing: true }
const none = { q: '', tier: '', country: '' }

const draw = (element: React.ReactElement) => {
  const page = document.createElement('div')
  page.innerHTML = renderToStaticMarkup(element)
  return page
}
const words = (page: HTMLElement): string[] => {
  const found: string[] = []
  const walk = document.createTreeWalker(page, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) if (walk.currentNode.textContent?.trim()) found.push(walk.currentNode.textContent.trim())
  return found
}

function marked<T>(value: T): T {
  if (typeof value === 'string') return `¤${value}` as T
  if (typeof value === 'function') return ((...args: unknown[]) => `¤${(value as (...a: unknown[]) => string)(...args)}`) as T
  return Object.fromEntries(Object.entries(value as object).map(([key, entry]) => [key, marked(entry)])) as T
}

const REGISTRIES = [HUB_STRINGS, BRAND_STRINGS, CURRENCY_STRINGS, HEAD_STRINGS] as Record<string, unknown>[]
const HUB_BRANDS: HubBrand[] = [{ handle: 'sample-atelier', name: 'Sample Atelier', country: 'Switzerland', tier: 'Independent', referenceCount: 2 }]

async function samplePage(over: Partial<BrandPage> = {}): Promise<BrandPage> {
  return { ...(await getBrandPage('sample-atelier'))!, ...over }
}

describe('while English is the only language', () => {
  it('has no other addresses, no hreflang and no switch', async () => {
    expect(allLanguages().map((l) => l.code)).toEqual(['en'])
    // Next answers 404 to any first part that is not listed here, before it draws anything.
    expect([dynamicParams, generateStaticParams()]).toEqual([false, []])
    expect((await hubMetadata()).alternates).not.toHaveProperty('languages')
    expect(renderToStaticMarkup(<LanguageSwitch current="en" hrefFor={(code) => hubPath(code)} />)).toBe('')
    const unknown = Promise.resolve({ lang: 'fr' })
    await expect(LocalHubRoute({ params: unknown, searchParams: Promise.resolve({}) })).rejects.toThrow('NOT_FOUND')
    await expect(LocalLayout({ params: unknown, children: null })).rejects.toThrow('NOT_FOUND')
  })

  it('has every word of every language that is on', () => {
    for (const language of allLanguages()) {
      for (const registry of REGISTRIES) expect(registry[language.code], language.code).toBeDefined()
    }
  })
})

describe('with a second language', () => {
  beforeAll(() => {
    EXTRA_LANGUAGES.push({ code: 'qaa', name: 'Testish', dir: 'ltr', locale: 'en-GB' })
    for (const registry of REGISTRIES) registry.qaa = marked(registry.en)
  })
  afterAll(() => {
    EXTRA_LANGUAGES.length = 0
    for (const registry of REGISTRIES) delete registry.qaa
  })

  it('gives it its own addresses', () => {
    expect(hubPath('qaa')).toBe('/qaa')
    expect(brandPath('sample-atelier', 'qaa')).toBe('/qaa/brands/sample-atelier')
    expect(hubPath()).toBe('/')
    expect(brandPath('sample-atelier')).toBe('/brands/sample-atelier')
    expect(generateStaticParams()).toEqual([{ lang: 'qaa' }])
  })

  it('pairs the addresses with hreflang, each page its own canonical', async () => {
    const languages = { en: `${BASE}/`, qaa: `${BASE}/qaa`, 'x-default': `${BASE}/` }
    expect(hubHead(options).alternates).toEqual({ canonical: `${BASE}/`, languages })
    const local = hubHead(options, 'qaa')
    expect(local.alternates).toEqual({ canonical: `${BASE}/qaa`, languages })
    expect(local.title.startsWith('¤')).toBe(true)

    const second = brandHead(await samplePage({ page: 2 }), options, 'qaa')
    expect(second.alternates.canonical).toBe(`${BASE}/qaa/brands/sample-atelier?page=2`)
    expect(second.alternates.languages).toMatchObject({ en: `${BASE}/brands/sample-atelier?page=2` })
    expect(second.description).toContain('¤')
  })

  it('lists every language in the sitemap', () => {
    const map = buildSitemap({ brands: [{ handle: 'sample-atelier', updatedAt: '2026-12-01' }], watches: [] }, options)
    expect(map.map((entry) => entry.url)).toEqual([
      `${BASE}/`, `${BASE}/qaa`, `${BASE}/brands/sample-atelier`, `${BASE}/qaa/brands/sample-atelier`,
    ])
    for (const entry of map) expect(Object.keys(entry.alternates!.languages!)).toEqual(['en', 'qaa', 'x-default'])
  })

  it('writes the whole hub from the strings files and keeps its links in the language', () => {
    const page = draw(<Hub brands={HUB_BRANDS} filter={none} lang="qaa" />)
    const data = ['Sample Atelier', 'Switzerland', 'Independent', 'Switzerland · Independent', 'English', 'Testish']
    expect(words(page).filter((text) => !text.includes('¤') && !data.includes(text))).toEqual([])
    expect(page.querySelector('[data-brand-card] a')?.getAttribute('href')).toBe('/qaa/brands/sample-atelier')
  })

  it('writes the whole brand page from the strings files and keeps its links in the language', async () => {
    const sample = await samplePage()
    const items = [{ ...sample.items[0], handle: 'sa-1', title: 'Made Up Piece', reference: 'SA-1', photo: null }]
    const full = { ...sample, items, total: 60, page: 2, collections: [{ handle: 'heritage', name: 'Heritage' }] }
    const page = draw(<BrandGallery page={full} query={{ page: 2 }} lang="qaa" />)
    const { brand } = sample
    const data = [brand.name, brand.story, [brand.country, brand.tier].filter(Boolean).join(' · '), 'Made Up Piece', 'Heritage', 'USD', 'English', 'Testish']
    // The currency block is drawn by the browser from the page's own language; its own test is below.
    page.querySelector('[data-currency]')?.remove()
    const amount = /^USD\s[\d,]+$/ // an estimate on a card: a number, written the same in every language
    expect(words(page).filter((text) => !text.includes('¤') && !data.includes(text) && !amount.test(text))).toEqual([])
    const hrefs = [...page.querySelectorAll('nav a')].map((a) => a.getAttribute('href')!)
    const labels = [...page.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')!)
    expect(labels.filter((label) => !label.startsWith('¤'))).toEqual([])
    const inLanguage = hrefs.filter((href) => href.startsWith('/qaa/'))
    // Every link of the pills, filters and pages stays in the language; only the switch goes to English.
    expect(hrefs.length - inLanguage.length).toBe(1)
  })

  it('serves its pages under their own route, with a switch to the English ones', async () => {
    const hub = draw(await LocalHubRoute({ params: Promise.resolve({ lang: 'qaa' }), searchParams: Promise.resolve({}) }))
    const link = hub.querySelector('a[hreflang="en"]')
    expect(link?.getAttribute('href')).toBe('/')
    expect((await localHubMetadata({ params: Promise.resolve({ lang: 'qaa' }) })).title).toContain('¤')

    const route = { params: Promise.resolve({ lang: 'qaa', brand: 'sample-atelier' }), searchParams: Promise.resolve({}) }
    expect(draw(await LocalBrandRoute(route)).querySelector('a[hreflang="en"]')?.getAttribute('href')).toBe('/brands/sample-atelier')
    expect((await localBrandMetadata(route)).alternates?.canonical).toContain('/qaa/brands/sample-atelier')
  })

  it('marks the language and direction around its pages, and tells the currency block', async () => {
    const layout = await LocalLayout({ params: Promise.resolve({ lang: 'qaa' }), children: <p>inside</p> })
    const page = draw(layout)
    expect(page.querySelector('[lang="qaa"][dir="ltr"] p')?.textContent).toBe('inside')

    const { LanguageProvider } = await import('@/components/ui/language')
    const { CurrencySwitcher } = await import('@/features/currency-switcher')
    const block = draw(
      <LanguageProvider lang="qaa">
        <CurrencySwitcher />
      </LanguageProvider>,
    )
    expect(words(block).every((text) => text.startsWith('¤'))).toBe(true)
  })

  it('sends an unknown brand on in the same language', async () => {
    const route = { params: Promise.resolve({ lang: 'qaa', brand: 'nobody' }), searchParams: Promise.resolve({}) }
    await expect(LocalBrandRoute(route)).rejects.toThrow(/NOT_FOUND|REDIRECT/)
    expect((await getHub()).brands.length).toBeGreaterThan(0)
  })
})
