// B-1.4: the stand-ins Person A builds against (contracts C7, C8 and C14 in team/contracts/widgets.md).
// Each test pins a name and its signature. Phase 2 replaces the insides; a failing signature test here means a
// contract was broken, so change the contract (with Person A's review) before changing the test.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, expectTypeOf, it } from 'vitest'

import ImportPreviewDefault, { ImportPreview } from '@/components/admin/ImportPreview'
import { enquiryUrl, type LinkWatch, quoteUrl, sellUrl, takedownUrl } from '@/domain/whatsapp/links'
import { Compare, MAX_COMPARE } from '@/features/compare'
import { EnquiryButtons, QuoteButton, SellButton } from '@/features/enquiry'
import { InstagramFeed } from '@/features/instagram-feed'
import { PhotoCredit } from '@/features/legal'
import { WatchDetail } from '@/features/watch-detail'
import { track, type TrackProps, ZI_EVENTS, type ZiEvent } from '@/lib/analytics'
import { isIndexingOn, type SecurityHeader, securityHeaders } from '@/lib/security-headers'
import {
  type BrandPage,
  type BrandPageQuery,
  getBrandPage,
  getHub,
  getSitemapEntries,
  getWatchPage,
  type Hub,
  type RedirectRow,
  redirectFor,
  type SitemapEntries,
  type WatchCard,
  type WatchPage,
} from '@/server/queries'

const root = process.cwd()
const html = (element: ReactElement) => renderToStaticMarkup(element)
const hrefs = (markup: string) =>
  [...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&#x27;/g, "'").replace(/&amp;/g, '&'))
const watch: LinkWatch = { handle: 'fpj-cb', brandName: 'F.P. Journe', reference: 'CB', title: 'Chronomètre Bleu' }

describe('C14 track()', () => {
  it('takes exactly the five event names and optional brand, watch, country and currency', () => {
    expectTypeOf<ZiEvent>().toEqualTypeOf<
      'zi_view_brand' | 'zi_open_watch' | 'zi_enquiry' | 'zi_sell' | 'zi_currency_change'
    >()
    expectTypeOf<TrackProps>().toEqualTypeOf<{ brand?: string; watch?: string; country?: string; currency?: string }>()
    expectTypeOf(track).toEqualTypeOf<(event: ZiEvent, props?: TrackProps) => void>()
    expect([...ZI_EVENTS]).toEqual(['zi_view_brand', 'zi_open_watch', 'zi_enquiry', 'zi_sell', 'zi_currency_change'])
    for (const event of ZI_EVENTS) expect(track(event, { brand: 'sample-atelier' })).toBeUndefined()
  })
  it('refuses any other event name when the code is compiled', () => {
    // @ts-expect-error -- zi_add_to_cart is not one of the five names of contract C14, so tsc must refuse it.
    track('zi_add_to_cart')
    // @ts-expect-error -- names are exact: a different spelling of a real name is refused too.
    track('ZI_ENQUIRY')
  })
  it('the five names are written in team/contracts/widgets.md', () => {
    const contract = readFileSync(join(root, 'team', 'contracts', 'widgets.md'), 'utf8')
    for (const event of ZI_EVENTS) expect(contract).toContain(`\`${event}\``)
  })
})

describe('C7 security headers', () => {
  it('securityHeaders() is an empty list and isIndexingOn() is false until B-2.4 and AP-31', () => {
    expectTypeOf(securityHeaders).toEqualTypeOf<() => SecurityHeader[]>()
    expectTypeOf<SecurityHeader>().toEqualTypeOf<{ key: string; value: string }>()
    expectTypeOf(isIndexingOn).toEqualTypeOf<() => boolean>()
    expect(securityHeaders()).toEqual([])
    expect(isIndexingOn()).toBe(false)
  })
})

describe('C7 page-data functions (src/server/queries)', () => {
  it('getHub() returns the active brands with their reference counts', async () => {
    expectTypeOf(getHub).toEqualTypeOf<() => Promise<Hub>>()
    const hub = await getHub()
    expect(hub.brands.map((b) => b.handle)).toEqual(['sample-atelier', 'sample-maison'])
    expect(hub.brands[0].referenceCount).toBe(30)
  })
  it('getBrandPage(handle, query) takes search, collection, audience, production and page, and returns that page and the total', async () => {
    expectTypeOf(getBrandPage).toEqualTypeOf<(handle: string, query?: BrandPageQuery) => Promise<BrandPage | null>>()
    expectTypeOf<BrandPageQuery>().toEqualTypeOf<{
      search?: string
      collection?: string
      audience?: 'men' | 'ladies' | 'unisex' | 'unspecified'
      production?: 'in_production' | 'discontinued' | 'unique_or_commission' | 'not_confirmed'
      page?: number
    }>()
    expectTypeOf<BrandPage['items']>().toEqualTypeOf<WatchCard[]>()
    expectTypeOf<BrandPage['total']>().toEqualTypeOf<number>()

    const first = await getBrandPage('sample-atelier')
    expect(first).not.toBeNull()
    expect(first!.items).toHaveLength(first!.pageSize)
    expect(first!.total).toBe(30)
    expect(first!.page).toBe(1)
    const second = await getBrandPage('sample-atelier', { page: 2 })
    expect(second!.items).toHaveLength(30 - first!.pageSize)
    // A reference that sits on the last page is found by search, not only among the cards already loaded.
    const found = await getBrandPage('sample-atelier', { search: 'sa-030' })
    expect(found!.items.map((w) => w.reference)).toEqual(['SA-030'])
    expect(found!.total).toBe(1)
    const ladies = await getBrandPage('sample-atelier', { audience: 'ladies', production: 'discontinued' })
    expect(ladies!.items.every((w) => w.audience === 'ladies' && w.productionStatus === 'discontinued')).toBe(true)
    expect(ladies!.total).toBe(ladies!.items.length)
    const collection = await getBrandPage('sample-atelier', { collection: 'sample-atelier-heritage' })
    expect(collection!.items.every((w) => w.collectionHandle === 'sample-atelier-heritage')).toBe(true)
    expect(await getBrandPage('no-such-brand')).toBeNull()
    expect(await getBrandPage('sample-draft')).toBeNull()
  })
  it('getWatchPage(brandHandle, handle) returns an active watch of that brand, or null', async () => {
    expectTypeOf(getWatchPage).toEqualTypeOf<(brandHandle: string, handle: string) => Promise<WatchPage | null>>()
    const page = await getWatchPage('sample-atelier', 'sample-atelier-001')
    expect(page!.watch.reference).toBe('SA-001')
    expect(page!.brand.handle).toBe('sample-atelier')
    expect(page!.photos.length).toBeGreaterThan(0)
    expect(await getWatchPage('sample-maison', 'sample-atelier-001')).toBeNull()
    expect(await getWatchPage('sample-atelier', 'sample-atelier-draft')).toBeNull()
  })
  it('redirectFor(kind, from) returns the redirect row {kind, from, to} for an old handle, or null', async () => {
    expectTypeOf(redirectFor).toEqualTypeOf<(kind: 'brand' | 'watch', from: string) => Promise<RedirectRow | null>>()
    expectTypeOf<RedirectRow>().toEqualTypeOf<{ kind: 'brand' | 'watch'; from: string; to: string }>()
    expect(await redirectFor('watch', 'sample-atelier-old-001')).toEqual({
      kind: 'watch',
      from: 'sample-atelier-old-001',
      to: 'sample-atelier-001',
    })
    expect(await redirectFor('brand', 'sample-atelier-old-001')).toBeNull()
    expect(await redirectFor('watch', 'never-existed')).toBeNull()
  })
  it('getSitemapEntries() returns {brands: {handle, updatedAt}[], watches: {brandHandle, handle, updatedAt}[]} for active records only', async () => {
    expectTypeOf(getSitemapEntries).toEqualTypeOf<() => Promise<SitemapEntries>>()
    expectTypeOf<SitemapEntries>().toEqualTypeOf<{
      brands: { handle: string; updatedAt: string }[]
      watches: { brandHandle: string; handle: string; updatedAt: string }[]
    }>()
    const entries = await getSitemapEntries()
    expect(entries.brands.map((b) => b.handle)).toEqual(['sample-atelier', 'sample-maison'])
    expect(entries.watches).toHaveLength(32)
    expect(entries.watches.map((w) => w.handle)).not.toContain('sample-atelier-draft')
    expect(Object.keys(entries.watches[0]).sort()).toEqual(['brandHandle', 'handle', 'updatedAt'])
  })
  it('the page-data stand-ins never import payload or a database driver', () => {
    const folder = join(root, 'src', 'server', 'queries')
    for (const file of readdirSync(folder)) {
      const source = readFileSync(join(folder, file), 'utf8')
      expect(source, file).not.toMatch(/from ['"](payload|@payloadcms\/[^'"]+|@payload-config|pg)['"]/)
    }
  })
})

describe('C7 enquiry buttons (src/features/enquiry)', () => {
  it('EnquiryButtons({watch}) links the enquiry ZI-{handle} and the quote', () => {
    expectTypeOf(EnquiryButtons).parameter(0).toEqualTypeOf<{ watch: LinkWatch }>()
    expect(hrefs(html(createElement(EnquiryButtons, { watch })))).toEqual([enquiryUrl(watch), quoteUrl(watch)])
  })
  it('QuoteButton({watch}) links the quote', () => {
    expectTypeOf(QuoteButton).parameter(0).toEqualTypeOf<{ watch: LinkWatch }>()
    expect(hrefs(html(createElement(QuoteButton, { watch })))).toEqual([quoteUrl(watch)])
  })
  it('SellButton({watch?}) links ZI-SELL-{handle}, or ZI-SELL without a watch', () => {
    expectTypeOf(SellButton).parameter(0).toEqualTypeOf<{ watch?: LinkWatch }>()
    expect(hrefs(html(createElement(SellButton, { watch })))).toEqual([sellUrl(watch)])
    expect(hrefs(html(createElement(SellButton, {})))).toEqual([sellUrl()])
  })
})

describe('C7 page blocks', () => {
  it('PhotoCredit({credit, sourceUrl, watchHandle}) shows the credit, the source and "Ask us to remove it"', () => {
    expectTypeOf(PhotoCredit).parameter(0).toEqualTypeOf<{ credit: string; sourceUrl: string; watchHandle: string }>()
    const markup = html(
      createElement(PhotoCredit, { credit: 'Sample Atelier', sourceUrl: 'https://example.com/p/1', watchHandle: 'fpj-cb' }),
    )
    expect(markup).toContain('Sample Atelier')
    expect(markup).toContain('Ask us to remove it')
    expect(hrefs(markup)).toEqual(['https://example.com/p/1', takedownUrl('fpj-cb', 'https://example.com/p/1')])
  })
  it('WatchDetail({page}) renders a watch page from getWatchPage', async () => {
    expectTypeOf(WatchDetail).parameter(0).toEqualTypeOf<{ page: WatchPage }>()
    const page = (await getWatchPage('sample-atelier', 'sample-atelier-001'))!
    const markup = html(createElement(WatchDetail, { page }))
    expect(markup).toContain(page.watch.title)
    expect(markup).toContain('ZI-sample-atelier-001')
  })
  it('Compare({watches}) takes up to MAX_COMPARE (3) watch pages', async () => {
    expectTypeOf(Compare).parameter(0).toEqualTypeOf<{ watches: WatchPage[] }>()
    expect(MAX_COMPARE).toBe(3)
    const page = (await getWatchPage('sample-atelier', 'sample-atelier-001'))!
    expect(html(createElement(Compare, { watches: [page] }))).toContain(page.watch.title)
  })
  it('InstagramFeed() takes no props and links the @zeuskickshyd profile', () => {
    expectTypeOf(InstagramFeed).parameters.toEqualTypeOf<[]>()
    expect(hrefs(html(createElement(InstagramFeed)))).toEqual(['https://www.instagram.com/zeuskickshyd/'])
  })
})

describe('C8 admin stand-in', () => {
  it('ImportPreview is the default and a named export of src/components/admin/ImportPreview.tsx', () => {
    expect(ImportPreviewDefault).toBe(ImportPreview)
    expectTypeOf(ImportPreview).parameters.toEqualTypeOf<[]>()
    expect(html(createElement(ImportPreview))).toContain('Import preview')
  })
})
