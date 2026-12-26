// @vitest-environment jsdom
// A-2.3 (PRD PUB-1): the hub, the shared page states and the thin routes. The page-data functions are the B-1.4 sample
// stand-ins here, and the brands in the filter tests are made up.
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const moved = vi.hoisted(() => ({ notFound: vi.fn(), redirect: vi.fn() }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    moved.notFound()
    throw new Error('NOT_FOUND')
  },
  permanentRedirect: (to: string) => {
    moved.redirect(to)
    throw new Error('REDIRECT')
  },
}))

import BrandRoute from '@/app/(frontend)/brands/[brand]/page'
import WatchRoute from '@/app/(frontend)/brands/[brand]/[watch]/page'
import ErrorPage from '@/app/(frontend)/error'
import Loading from '@/app/(frontend)/loading'
import NotFound from '@/app/(frontend)/not-found'
import HubRoute, { generateMetadata } from '@/app/(frontend)/page'
import { filterBrands, Hub, hubOptions, readHubFilter } from '@/features/hub'
import type { HubBrand } from '@/server/queries'

const brand = (name: string, country: string | null, tier: string | null, referenceCount = 1): HubBrand => ({
  handle: name.toLowerCase().replace(/ /g, '-'),
  name,
  country,
  tier,
  referenceCount,
})
const BRANDS = [
  brand('Sample Atelier', 'Switzerland', 'Independent', 12),
  brand('Demo Maison', 'France', 'Maison', 1),
  brand('Test Horlogerie', 'Switzerland', 'Maison', 0),
]
const none = { q: '', tier: '', country: '' }

const draw = (element: React.ReactElement) => {
  const page = document.createElement('div')
  page.innerHTML = renderToStaticMarkup(element)
  return page
}
const names = (page: HTMLElement) => [...page.querySelectorAll('[data-brand-card] h2')].map((h) => h.textContent)
const open = async (params: Record<string, string> = {}) => draw(await HubRoute({ searchParams: Promise.resolve(params) }))

describe('the filters', () => {
  it('search by name, without caring about case or spaces around it', () => {
    expect(filterBrands(BRANDS, { ...none, q: '  atel ' }).map((b) => b.name)).toEqual(['Sample Atelier'])
  })
  it('combine tier and country', () => {
    expect(filterBrands(BRANDS, { q: '', tier: 'Maison', country: 'Switzerland' }).map((b) => b.name)).toEqual([
      'Test Horlogerie',
    ])
  })
  it('offer each tier and country once, in order', () => {
    expect(hubOptions(BRANDS)).toEqual({ tiers: ['Independent', 'Maison'], countries: ['France', 'Switzerland'] })
  })
  it('read one text of each from the address', () => {
    expect(readHubFilter({ q: ['first', 'second'], tier: undefined, country: 'France' })).toEqual({
      q: 'first',
      tier: '',
      country: 'France',
    })
  })
})

describe('the hub', () => {
  it('lists the brands by name with country, tier and reference count, each a link to its page', () => {
    const page = draw(<Hub brands={BRANDS} filter={none} />)
    expect(names(page)).toEqual(['Demo Maison', 'Sample Atelier', 'Test Horlogerie'])
    const card = page.querySelectorAll('[data-brand-card]')[1]
    expect(card.textContent).toContain('12 references')
    expect(card.textContent).toContain('Switzerland')
    expect(card.querySelector('a')?.getAttribute('href')).toBe('/brands/sample-atelier')
    expect(page.textContent).toContain('1 reference')
    expect(page.textContent).not.toContain('1 references')
  })
  it('keeps the chosen filters in the form, which works without JavaScript', () => {
    const page = draw(<Hub brands={BRANDS} filter={{ q: 'demo', tier: 'Maison', country: 'France' }} />)
    const form = page.querySelector('form')
    expect(form?.getAttribute('method')).toBe('get')
    expect(page.querySelector('input[name="q"]')?.getAttribute('value')).toBe('demo')
    expect(page.querySelector('select[name="tier"] option[selected]')?.textContent).toBe('Maison')
    expect(page.querySelector('select[name="country"] option[selected]')?.textContent).toBe('France')
  })
  it('says so when no brand matches, and when there is no brand yet', () => {
    expect(draw(<Hub brands={BRANDS} filter={{ ...none, q: 'nothing like it' }} />).textContent).toMatch(/No brand matches/)
    expect(draw(<Hub brands={[]} filter={none} />).textContent).toMatch(/No brands are listed yet/)
  })
})

describe('the home page', () => {
  it('shows only active brands, then the Instagram block below them', async () => {
    const page = await open()
    expect(names(page).length).toBe(2)
    expect(page.textContent).not.toMatch(/draft/i)
    const cards = page.querySelector('[data-brand-card]') as Element
    const instagram = page.querySelector('section[aria-label="Instagram"]') as Element
    expect(cards.compareDocumentPosition(instagram) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it('filters from the address', async () => {
    expect(names(await open({ q: 'maison' }))).toHaveLength(1)
  })
  it('has a title, a canonical address and structured data with no price', async () => {
    const head = await generateMetadata()
    expect(head.title).toMatch(/\| Zeus Independent$/)
    expect(head.alternates?.canonical).toBeTruthy()
    const data = (await open()).querySelector('script[type="application/ld+json"]')?.textContent ?? ''
    expect(JSON.parse(data)['@type']).toBe('CollectionPage')
    expect(data).not.toMatch(/price|offer/i)
  })
})

describe('the shared states', () => {
  it('loading, error and not-found each say what happened and offer a way on', () => {
    expect(draw(<Loading />).querySelector('[role="status"]')?.textContent).toMatch(/Loading/)
    const error = draw(<ErrorPage error={new Error('a secret reason')} reset={() => {}} />)
    expect(error.textContent).toMatch(/Something went wrong/)
    expect(error.textContent).not.toContain('a secret reason')
    expect(error.querySelector('button')?.textContent).toMatch(/Try again/)
    expect(draw(<NotFound />).querySelector('a')?.getAttribute('href')).toBe('/')
  })
})

describe('an address that is not there', () => {
  beforeEach(() => {
    moved.notFound.mockClear()
    moved.redirect.mockClear()
  })
  const brandPage = (handle: string) => BrandRoute({ params: Promise.resolve({ brand: handle }), searchParams: Promise.resolve({}) })
  const watchPage = (handle: string, watch: string) => WatchRoute({ params: Promise.resolve({ brand: handle, watch }) })

  it('of a renamed brand goes on to the new one', async () => {
    await expect(brandPage('sample-atelier-old')).rejects.toThrow('REDIRECT')
    expect(moved.redirect).toHaveBeenCalledWith('/brands/sample-atelier')
  })
  it('of a renamed watch, or of a watch under a renamed brand, goes on too', async () => {
    await expect(watchPage('sample-atelier', 'sample-atelier-old-001')).rejects.toThrow('REDIRECT')
    await expect(watchPage('sample-atelier-old', 'sample-atelier-001')).rejects.toThrow('REDIRECT')
    expect(moved.redirect.mock.calls).toEqual([
      ['/brands/sample-atelier/sample-atelier-001'],
      ['/brands/sample-atelier/sample-atelier-001'],
    ])
  })
  it('that was never there is not found', async () => {
    await expect(brandPage('no-such-brand')).rejects.toThrow('NOT_FOUND')
    await expect(watchPage('sample-atelier', 'no-such-watch')).rejects.toThrow('NOT_FOUND')
    expect(moved.redirect).not.toHaveBeenCalled()
  })
  it('of a draft watch is not found', async () => {
    await expect(watchPage('sample-atelier', 'sample-atelier-draft')).rejects.toThrow('NOT_FOUND')
  })
})
