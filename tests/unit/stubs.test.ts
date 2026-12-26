// B-1.4: the stand-ins Person A builds against (contracts C7, C8 and C14 in team/contracts/widgets.md).
// Each test pins a name and its signature. Phase 2 replaces the insides; a failing signature test here means a
// contract was broken, so change the contract (with Person A's review) before changing the test.
// The signature pins (expectTypeOf and @ts-expect-error) fail under `pnpm typecheck`, not under `pnpm test:unit`:
// vitest does not check types, so run both.
// Behaviour pins of stand-in insides (securityHeaders() equals [], ImportPreview takes no props) are not part of the
// contract: the named later packages replace them (B-2.4 for the security headers, B-5.6 for ImportPreview).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, expectTypeOf, it } from 'vitest'

import ImportPreviewDefault, { ImportPreview } from '@/components/admin/ImportPreview'
import { type EnquiryWatch, enquiryUrl, type LinkWatch, quoteUrl, sellUrl, takedownUrl } from '@/domain/whatsapp/links'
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
  type WatchDetailData,
  type WatchPage,
} from '@/server/queries'

const root = process.cwd()
const html = (element: ReactElement) => renderToStaticMarkup(element)
const hrefs = (markup: string) =>
  [...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&#x27;/g, "'").replace(/&amp;/g, '&'))
const watch: EnquiryWatch = {
  handle: 'fpj-cb',
  brandHandle: 'f-p-journe',
  brandName: 'F.P. Journe',
  reference: 'CB',
  title: 'Chronomètre Bleu',
}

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
  // B-2.4 replaced the stand-in's empty list (its behaviour pin, as noted at the top); the signatures stay pinned.
  it('securityHeaders() keeps its signature and isIndexingOn() is false until AP-31', () => {
    expectTypeOf(securityHeaders).toEqualTypeOf<() => SecurityHeader[]>()
    expectTypeOf<SecurityHeader>().toEqualTypeOf<{ key: string; value: string }>()
    expectTypeOf(isIndexingOn).toEqualTypeOf<() => boolean>()
    expect(Array.isArray(securityHeaders())).toBe(true)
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
    // A page number that is not a finite number (for example Number('abc') from the address) gives page 1.
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const result = await getBrandPage('sample-atelier', { page: bad })
      expect(result!.page, String(bad)).toBe(1)
      expect(result!.items, String(bad)).toEqual(first!.items)
    }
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
  it('BrandPage.audiences names the Ladies and Men buttons the whole brand can fill, whatever the search or filter (AP-17)', async () => {
    // Optional: Phase 2 only adds optional fields, so a page made without it stays valid.
    expectTypeOf<BrandPage['audiences']>().toEqualTypeOf<('ladies' | 'men')[] | undefined>()
    expect((await getBrandPage('sample-atelier'))!.audiences).toEqual(['ladies', 'men'])
    expect((await getBrandPage('sample-atelier', { search: 'no such piece' }))!.audiences).toEqual(['ladies', 'men'])
    // Sample Maison has a men's and a unisex watch, so a page test has a brand without a Ladies button.
    expect((await getBrandPage('sample-maison'))!.audiences).toEqual(['men'])
    expect((await getBrandPage('sample-maison', { audience: 'ladies' }))!.audiences).toEqual(['men'])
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
    // Any way of loading payload, @payloadcms/*, @payload-config or pg (or a subpath of one): `from '...'`,
    // a side-effect `import '...'`, a dynamic `import('...')` or `require('...')`.
    const banned = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"](?:payload|@payloadcms|@payload-config|pg)(?:\/[^'"]*)?['"]/
    for (const bad of [
      "import { getPayload } from 'payload'",
      "import type { Watch } from '@payloadcms/db-postgres'",
      "import config from '@payload-config'",
      "import 'pg'",
      "const pg = await import('pg')",
      'const { Pool } = require("pg")',
      "import('payload/shared')",
    ])
      expect(bad).toMatch(banned)
    for (const fine of ["from './types'", "import 'pgx-other'", "from 'payloads'", "// a page (pg) of results"])
      expect(fine).not.toMatch(banned)

    // B-2.3: index.ts and read.ts now hold the real queries and read the database. Every file the stand-ins (which
    // the unit tests use) and the pages' type imports load must still never load payload or a database driver.
    const folder = join(root, 'src', 'server', 'queries')
    const databaseFree = ['stand-ins.ts', 'sample-data.ts', 'types.ts', 'shape.ts', 'cache-tags.ts']
    expect(readdirSync(folder)).toEqual(expect.arrayContaining(databaseFree))
    for (const file of databaseFree) {
      const source = readFileSync(join(folder, file), 'utf8')
      expect(source, file).not.toMatch(banned)
    }
    // ...and the stand-ins load nothing else of this folder (never the real index.ts or read.ts).
    const standIns = readFileSync(join(folder, 'stand-ins.ts'), 'utf8')
    const local = [...standIns.matchAll(/from\s*['"]\.\/([^'"]+)['"]/g)].map((m) => `${m[1]}.ts`)
    for (const file of local) expect(databaseFree, `stand-ins.ts imports ${file}`).toContain(file)
  })
})

describe('C7 enquiry buttons (src/features/enquiry)', () => {
  it('EnquiryWatch is LinkWatch plus brandHandle, and a WatchCard or a WatchDetailData can be passed as one', () => {
    expectTypeOf<EnquiryWatch>().toEqualTypeOf<LinkWatch & { brandHandle: string }>()
    expectTypeOf<WatchCard>().toExtend<EnquiryWatch>()
    expectTypeOf<WatchDetailData>().toExtend<EnquiryWatch>()
  })
  it('EnquiryButtons({watch}) links the enquiry ZI-{handle} and the quote', () => {
    expectTypeOf(EnquiryButtons).parameter(0).toEqualTypeOf<{ watch: EnquiryWatch }>()
    expect(hrefs(html(createElement(EnquiryButtons, { watch })))).toEqual([enquiryUrl(watch), quoteUrl(watch)])
  })
  it('QuoteButton({watch}) links the quote', () => {
    expectTypeOf(QuoteButton).parameter(0).toEqualTypeOf<{ watch: EnquiryWatch }>()
    expect(hrefs(html(createElement(QuoteButton, { watch })))).toEqual([quoteUrl(watch)])
  })
  it('SellButton({watch?, brand?}) links ZI-SELL-{handle}, or ZI-SELL without a watch', () => {
    expectTypeOf(SellButton)
      .parameter(0)
      .toEqualTypeOf<{ watch?: EnquiryWatch; brand?: { handle: string; name: string } }>()
    expect(hrefs(html(createElement(SellButton, { watch })))).toEqual([sellUrl(watch)])
    expect(hrefs(html(createElement(SellButton, {})))).toEqual([sellUrl()])
    // The brand page's Sell block passes only the brand: the code stays ZI-SELL.
    const brand = { handle: 'sample-atelier', name: 'Sample Atelier' }
    expect(hrefs(html(createElement(SellButton, { brand })))).toEqual([sellUrl()])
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
  it('PhotoCredit links the source only when it is a web link (isWebLink); otherwise it shows the credit without a link', () => {
    for (const sourceUrl of ['data:image/png;base64,iVBORw0KGgo=', 'javascript:alert(1)']) {
      const markup = html(createElement(PhotoCredit, { credit: 'Sample Atelier', sourceUrl, watchHandle: 'fpj-cb' }))
      expect(markup, sourceUrl).toContain('Sample Atelier')
      expect(markup, sourceUrl).toContain('Ask us to remove it')
      // Only the takedown link remains; no href opens the source itself.
      expect(hrefs(markup), sourceUrl).toEqual([takedownUrl('fpj-cb', sourceUrl)])
      expect(markup, sourceUrl).not.toMatch(/href="(?:data|javascript):/i)
    }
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
