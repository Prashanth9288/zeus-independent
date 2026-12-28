// A-2.5 (PRD PUB-12): the search-engine pieces every page calls: a unique title, description and canonical address,
// JSON-LD Product data WITHOUT any price offer, the sitemap and robots.txt, and the noindex switch.
//
// The pages and their data come from the B-1.4 stand-ins (src/server/queries), so the tests run on sample data and
// need no database. The one indexing switch is isIndexingOn() in src/lib/security-headers.ts (Person B's file); it is
// mocked here so a test can turn it on and off.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

const indexing = vi.hoisted(() => ({ on: false }))
vi.mock('@/lib/security-headers', () => ({
  isIndexingOn: () => indexing.on,
  securityHeaders: () => [],
}))

import robotsRoute from '@/app/robots'
import sitemapRoute, { dynamic as sitemapDynamic } from '@/app/sitemap'
import {
  SITE_NAME,
  brandHead,
  brandJsonLd,
  brandPath,
  buildRobots,
  buildSitemap,
  compareHead,
  hubHead,
  hubJsonLd,
  hubPath,
  readPublicBase,
  serializeJsonLd,
  watchHead,
  watchJsonLd,
  watchPath,
} from '@/lib/seo'
import { clip, isBlank, tidy } from '@/lib/seo/text'
import { getBrandPage, getHub, getSitemapEntries, getWatchPage, type BrandPage, type WatchPage } from '@/server/queries'

const BASE = 'https://shop.example.test/apps/zi'
// Built from code points: a raw line separator or ellipsis typed into this file would be invisible and easy to lose.
const ELLIPSIS = String.fromCharCode(0x2026)
const LINE_SEPARATOR = String.fromCharCode(0x2028)
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029)

afterEach(() => {
  indexing.on = false
  vi.unstubAllEnvs()
})

async function sampleWatch(handle = 'sample-atelier-001', brand = 'sample-atelier'): Promise<WatchPage> {
  const page = await getWatchPage(brand, handle)
  if (!page) throw new Error(`no sample watch ${handle}`)
  return page
}

async function sampleBrand(brand = 'sample-atelier', page = 1): Promise<BrandPage> {
  const result = await getBrandPage(brand, { page })
  if (!result) throw new Error(`no sample brand ${brand}`)
  return result
}

describe('readPublicBase (ZI_PUBLIC_URL)', () => {
  it('uses this computer when nothing is set', () => {
    expect(readPublicBase({})).toBe('http://localhost:3000')
    expect(readPublicBase({ ZI_PUBLIC_URL: '' })).toBe('http://localhost:3000')
  })

  it('accepts an https address with or without a path prefix', () => {
    expect(readPublicBase({ ZI_PUBLIC_URL: 'https://shop.example.test' })).toBe('https://shop.example.test')
    expect(readPublicBase({ ZI_PUBLIC_URL: BASE })).toBe(BASE)
  })

  it('accepts plain http only on this computer', () => {
    expect(readPublicBase({ ZI_PUBLIC_URL: 'http://localhost:3000' })).toBe('http://localhost:3000')
    expect(readPublicBase({ ZI_PUBLIC_URL: 'http://127.0.0.1:3000/apps/zi' })).toBe('http://127.0.0.1:3000/apps/zi')
  })

  it.each([
    ['a trailing slash', 'https://shop.example.test/'],
    ['a trailing slash after a path', 'https://shop.example.test/apps/zi/'],
    ['plain http on another host', 'http://shop.example.test'],
    ['a query', 'https://shop.example.test/apps/zi?x=1'],
    ['a hash', 'https://shop.example.test/apps/zi#top'],
    ['a login part', 'https://user@shop.example.test'],
    ['spaces around it', ' https://shop.example.test'],
    ['quotes around it', '"https://shop.example.test"'],
    ['no scheme', 'shop.example.test'],
    ['another scheme', 'javascript:alert(1)'],
    ['a path that does not start the way a path should', 'https://shop.example.test//apps'],
  ])('refuses %s, and the error never repeats what was typed', (_label, value) => {
    let message = ''
    try {
      readPublicBase({ ZI_PUBLIC_URL: value })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('ZI_PUBLIC_URL')
    expect(message).not.toContain(value.trim() || 'never-empty')
  })
})

describe('page addresses', () => {
  it('gives the hub, a brand and a watch their own path', () => {
    expect(hubPath()).toBe('/')
    expect(brandPath('sample-atelier')).toBe('/brands/sample-atelier')
    expect(watchPath('sample-atelier', 'sample-atelier-001')).toBe('/brands/sample-atelier/sample-atelier-001')
  })

  it('encodes anything that is not plain in a handle, so a handle can never change the path', () => {
    expect(brandPath('a b')).toBe('/brands/a%20b')
    expect(brandPath('../x')).toBe('/brands/..%2Fx')
    expect(watchPath('a/b', 'c?d#e')).toBe('/brands/a%2Fb/c%3Fd%23e')
  })
})

describe('title, description and canonical address', () => {
  async function everyHead() {
    const heads: { kind: string; name: string; head: ReturnType<typeof hubHead> }[] = []
    heads.push({ kind: 'hub', name: 'hub', head: hubHead({ base: BASE }) })
    for (const brand of ['sample-atelier', 'sample-maison']) {
      const first = await sampleBrand(brand, 1)
      const pages = Math.ceil(first.total / first.pageSize)
      for (let n = 1; n <= pages; n += 1) {
        heads.push({ kind: 'brand', name: `${brand} page ${n}`, head: brandHead(await sampleBrand(brand, n), { base: BASE }) })
      }
      const { getSitemapEntries: entries } = await import('@/server/queries')
      const all = (await entries()).watches.filter((w) => w.brandHandle === brand)
      for (const w of all) {
        heads.push({ kind: 'watch', name: w.handle, head: watchHead(await sampleWatch(w.handle, brand), { base: BASE }) })
      }
    }
    return heads
  }

  it('is unique on every page type: hub, every brand page, every watch', async () => {
    const heads = await everyHead()
    expect(heads.length).toBeGreaterThan(30)
    for (const field of ['title', 'description'] as const) {
      const seen = new Map<string, string>()
      for (const { name, head } of heads) {
        const text = head[field]
        expect(text, `${name} has no ${field}`).toBeTruthy()
        expect(seen.get(text), `${name} repeats the ${field} of ${seen.get(text)}`).toBeUndefined()
        seen.set(text, name)
      }
    }
    const canonicals = heads.map(({ head }) => head.alternates.canonical)
    expect(new Set(canonicals).size).toBe(canonicals.length)
  })

  it('keeps a title to 60 characters and a description to 160, and ends the title of every page but a watch with the site name', async () => {
    for (const { kind, name, head } of await everyHead()) {
      expect(head.title.length, `${name} title`).toBeLessThanOrEqual(60)
      expect(head.description.length, `${name} description`).toBeLessThanOrEqual(160)
      // The owner's rule of 26 December 2026 (issue 97): a watch title gives that room to its reference.
      expect(head.title.endsWith(` | ${SITE_NAME}`), `${name} title ends`).toBe(kind !== 'watch')
    }
  })

  it('makes every canonical address absolute, on the public base, with no filter or search in it', async () => {
    for (const { name, head } of await everyHead()) {
      const canonical = head.alternates.canonical
      expect(canonical.startsWith(`${BASE}/`) || canonical === BASE, name).toBe(true)
      expect(canonical, name).not.toMatch(/[#]|search|collection|audience|production/)
    }
  })

  it('points page 1 of a brand at the plain brand address and later pages at their own', async () => {
    expect(brandHead(await sampleBrand('sample-atelier', 1), { base: BASE }).alternates.canonical).toBe(
      `${BASE}/brands/sample-atelier`,
    )
    const second = brandHead(await sampleBrand('sample-atelier', 2), { base: BASE })
    expect(second.alternates.canonical).toBe(`${BASE}/brands/sample-atelier?page=2`)
    expect(second.title).toContain('Page 2')
  })

  it('writes the derived brand description from its facts, in the singular for one reference', async () => {
    const page = await sampleBrand('sample-maison')
    expect(brandHead(page, { base: BASE }).description).toBe(
      'Sample Maison (Switzerland): 2 watch references on Zeus Independent. Ask Zeus Kicks about any piece.',
    )
    const one: BrandPage = { ...page, brand: { ...page.brand, referenceCount: 1, country: null } }
    expect(brandHead(one, { base: BASE }).description).toBe(
      'Sample Maison: 1 watch reference on Zeus Independent. Ask Zeus Kicks about any piece.',
    )
  })

  it('marks page 2 in both the title and the description, even when the words before it must be cut', async () => {
    const second = await sampleBrand('sample-atelier', 2)
    const plain = brandHead(second, { base: BASE })
    expect(plain.title).toBe(`Sample Atelier watches: Page 2 | ${SITE_NAME}`)
    expect(plain.description.endsWith(' Page 2.')).toBe(true)

    const wordy: BrandPage = {
      ...second,
      brand: {
        ...second.brand,
        seoTitle: 'A brand search title that is far longer than any title is allowed to be',
        seoDescription: 'A brand search description. '.repeat(12),
      },
    }
    const cut = brandHead(wordy, { base: BASE })
    // The brand's own title may have 70 characters, and the site name is added only when all of it fits (issue 97).
    expect(cut.title.length).toBeLessThanOrEqual(70)
    expect(cut.title.endsWith(': Page 2')).toBe(true)
    expect(cut.description.length).toBeLessThanOrEqual(160)
    expect(cut.description.endsWith(' Page 2.')).toBe(true)
  })

  it('uses the brand search copy when there is some, and its own words when there is not', async () => {
    const page = await sampleBrand('sample-maison')
    const own = brandHead(page, { base: BASE })
    expect(own.title).toBe(`Sample Maison watches | ${SITE_NAME}`)
    expect(own.description).toContain('Sample Maison')

    const withCopy: BrandPage = {
      ...page,
      brand: { ...page.brand, seoTitle: 'Maison, made up', seoDescription: 'Hand-written search copy for the brand.' },
    }
    const copied = brandHead(withCopy, { base: BASE })
    expect(copied.title).toBe(`Maison, made up | ${SITE_NAME}`)
    expect(copied.description).toBe('Hand-written search copy for the brand.')

    // Blank search copy counts as none.
    const blank: BrandPage = { ...page, brand: { ...page.brand, seoTitle: '   ', seoDescription: '' } }
    expect(brandHead(blank, { base: BASE }).title).toBe(own.title)
  })

  it('derives a watch title and description from brand, reference and name, and from nothing else a brand wrote', async () => {
    const page = await sampleWatch()
    const head = watchHead(page, { base: BASE })
    expect(head.title).toBe('Sample Atelier Heritage No. 1 (SA-001)')
    expect(head.description).toContain('Sample Atelier Heritage No. 1')
    expect(head.description).toContain('SA-001')
    expect(head.alternates.canonical).toBe(`${BASE}/brands/sample-atelier/sample-atelier-001`)

    const withBrandText: WatchPage = {
      ...page,
      watch: { ...page.watch, description: 'A BRAND WROTE THIS SENTENCE AND WE MUST NEVER COPY IT' },
    }
    const copy = watchHead(withBrandText, { base: BASE })
    expect(copy.description).toBe(head.description)
    expect(JSON.stringify(watchJsonLd(withBrandText, { base: BASE }))).not.toContain('NEVER COPY')
  })

  it('builds the watch description from its facts, and says so when a watch is limited', async () => {
    const plain = watchHead(await sampleWatch('sample-atelier-001'), { base: BASE })
    expect(plain.description).toBe(
      'Sample Atelier Heritage No. 1, reference SA-001. Steel case, 39 mm, Manual winding. Enquire with Zeus Kicks.',
    )
    // The 5th sample reference is a limited edition of 50.
    const limited = watchHead(await sampleWatch('sample-atelier-005'), { base: BASE })
    expect(limited.description).toBe(
      'Sample Atelier Heritage No. 5, reference SA-005. Steel case, 39 mm, Manual winding. Limited to 50 pieces. Enquire with Zeus Kicks.',
    )
  })

  it('leaves out the facts a watch does not have, and any number that is not a real number', async () => {
    const page = await sampleWatch()
    const bare: WatchPage = {
      ...page,
      watch: {
        ...page.watch,
        reference: null,
        caseMaterial: '  ',
        caseDiameterMm: Number.NaN,
        movement: null,
        limitedTo: 0,
      },
    }
    expect(watchHead(bare, { base: BASE }).description).toBe('Sample Atelier Heritage No. 1. Enquire with Zeus Kicks.')
    expect(watchHead(bare, { base: BASE }).title).toBe('Sample Atelier Heritage No. 1')
    const noLimit: WatchPage = { ...page, watch: { ...page.watch, limitedTo: Number.POSITIVE_INFINITY } }
    expect(watchHead(noLimit, { base: BASE }).description).not.toContain('Limited')
  })

  it('does not say the brand name twice, or the reference twice, whatever the letter case', async () => {
    const page = await sampleWatch()
    const doubled: WatchPage = {
      ...page,
      watch: { ...page.watch, title: 'Sample Atelier Heritage SA-001' },
    }
    expect(watchHead(doubled, { base: BASE }).title).toBe('Sample Atelier Heritage SA-001')

    const shouting: WatchPage = { ...page, watch: { ...page.watch, title: 'SAMPLE ATELIER Heritage sa-001' } }
    expect(watchHead(shouting, { base: BASE }).title).toBe('SAMPLE ATELIER Heritage sa-001')
    expect(watchJsonLd(shouting, { base: BASE }).name).toBe('SAMPLE ATELIER Heritage sa-001')
  })

  it('tidies the spaces around a reference everywhere it is used', async () => {
    const page = await sampleWatch()
    const padded: WatchPage = { ...page, watch: { ...page.watch, reference: '  SA-001   ' } }
    expect(watchHead(padded, { base: BASE }).title).toBe('Sample Atelier Heritage No. 1 (SA-001)')
    expect(watchHead(padded, { base: BASE }).description).toContain('reference SA-001.')
    expect(watchJsonLd(padded, { base: BASE }).mpn).toBe('SA-001')
  })

  it('shows no empty brackets for a reference that is only spaces', async () => {
    const page = await sampleWatch()
    const blank: WatchPage = { ...page, watch: { ...page.watch, reference: '   ' } }
    expect(watchHead(blank, { base: BASE }).title).toBe('Sample Atelier Heritage No. 1')
    expect(watchHead(blank, { base: BASE }).description).not.toContain('reference')
  })

  it('keeps a description to 160 characters however long the facts are', async () => {
    const page = await sampleWatch()
    const wordy: WatchPage = {
      ...page,
      watch: {
        ...page.watch,
        title: 'A very long watch name '.repeat(6),
        caseMaterial: 'Hand-brushed grade 5 titanium with a long description of its finish',
        movement: 'Manually wound calibre with a very long description of its finishing and its power reserve',
      },
    }
    const description = watchHead(wordy, { base: BASE }).description
    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.endsWith(ELLIPSIS)).toBe(true)
  })

  it('clips a long title at a word, never past 60 characters, and keeps the reference', async () => {
    const page = await sampleWatch()
    const long: WatchPage = {
      ...page,
      watch: { ...page.watch, title: 'A very long watch name that goes on and on and on and on and on and on' },
    }
    const head = watchHead(long, { base: BASE })
    expect(head.title.length).toBeLessThanOrEqual(60)
    expect(head.title.endsWith(' (SA-001)')).toBe(true)
    expect(head.title).toContain(ELLIPSIS)
    expect(head.title).not.toContain(` ${ELLIPSIS}`)
  })

  // The owner's four rules of 26 December 2026 (AP-17, issue 97).
  describe('the wording the owner approved', () => {
    const watchWith = async (watch: Partial<WatchPage['watch']>): Promise<WatchPage> => {
      const page = await sampleWatch()
      return { ...page, watch: { ...page.watch, ...watch } }
    }
    const titleOf = async (watch: Partial<WatchPage['watch']>) => watchHead(await watchWith(watch), { base: BASE }).title
    const brandWith = async (brand: Partial<BrandPage['brand']>, page = 1): Promise<BrandPage> => {
      const sample = await sampleBrand('sample-atelier', page)
      return { ...sample, brand: { ...sample.brand, ...brand } }
    }

    it('1: a watch title that is too long loses part of its name and never its reference', async () => {
      const ap = { brandName: 'Audemars Piguet', title: 'Selfwinding Chronograph 38 mm', reference: '26420CD.OO.A029VE.01' }
      expect(await titleOf(ap)).toBe(`Audemars Piguet Selfwinding${ELLIPSIS} (26420CD.OO.A029VE.01)`)
      // The name holds the reference, so cutting the name would lose it: it is put back in brackets.
      const inName = { brandName: 'Maison', title: 'Grand complication with a very long description 4946G-001', reference: '4946G-001' }
      const cut = await titleOf(inName)
      expect(cut.length).toBeLessThanOrEqual(60)
      expect(cut.endsWith(`${ELLIPSIS} (4946G-001)`)).toBe(true)
      expect(cut.split('4946G-001')).toHaveLength(2)
    })

    it('1: a name that already holds its reference stays as it is when it fits', async () => {
      expect(await titleOf({ brandName: 'Patek Philippe', title: 'Complications 4946G-001', reference: '4946G-001' })).toBe(
        'Patek Philippe Complications 4946G-001',
      )
    })

    it('1: two watches with the same long name and different references get different titles', async () => {
      const title = 'Selfwinding Chronograph with a flying tourbillon and an openworked dial'
      const [one, two] = [await titleOf({ title, reference: 'REF-1' }), await titleOf({ title, reference: 'REF-2' })]
      expect(one).not.toBe(two)
      expect([one.length, two.length].every((length) => length <= 60)).toBe(true)
    })

    it('1: a title stays within 60 characters even with a reference as long as that', async () => {
      expect((await titleOf({ reference: 'R'.repeat(80) })).length).toBeLessThanOrEqual(60)
      expect((await titleOf({ reference: 'R'.repeat(56) })).length).toBeLessThanOrEqual(60)
    })

    it('2: a brand description leaves out "Rest of world", which is no country', async () => {
      const description = async (country: string | null) =>
        brandHead(await brandWith({ name: 'Konstantin Chaykin', country, referenceCount: 66 }), { base: BASE }).description
      const plain = 'Konstantin Chaykin: 66 watch references on Zeus Independent. Ask Zeus Kicks about any piece.'
      expect(await description('Rest of world')).toBe(plain)
      expect(await description(' rest of  World ')).toBe(plain)
      expect(await description('Russia')).toContain('Konstantin Chaykin (Russia):')
    })

    it('3: a watch limited to one says "1 piece"', async () => {
      const limited = async (limitedTo: number) => watchHead(await watchWith({ limitedTo }), { base: BASE }).description
      expect(await limited(1)).toContain('Limited to 1 piece. ')
      expect(await limited(2)).toContain('Limited to 2 pieces. ')
    })

    it("4: a brand's own title keeps up to 70 characters, and takes the site name only when all of it fits", async () => {
      const own = async (seoTitle: string, page = 1) => brandHead(await brandWith({ seoTitle }, page), { base: BASE }).title
      const chaykin = 'Konstantin Chaykin watches: history, collection and enquiries'
      expect(await own(`${chaykin} | Zeus Independent`)).toBe(chaykin)
      expect(await own(chaykin)).toBe(chaykin)
      expect(await own(`${chaykin} | Zeus Independent`, 2)).toBe(`${chaykin}: Page 2`)
      expect(await own('Chaykin watches | Zeus Independent')).toBe(`Chaykin watches | ${SITE_NAME}`)
      expect((await own('A brand title of many words '.repeat(5), 2)).length).toBeLessThanOrEqual(70)
      // Only the site name is no title at all, so the brand's name is used.
      expect(await own('| Zeus Independent')).toBe(`Sample Atelier watches | ${SITE_NAME}`)
    })

    it('4: a title built from the brand name keeps the 60 limit and the site name', async () => {
      const title = brandHead(await brandWith({ seoTitle: null, name: 'A brand with a remarkably long name of its own' }), { base: BASE }).title
      expect(title.length).toBeLessThanOrEqual(60)
      expect(title.endsWith(` | ${SITE_NAME}`)).toBe(true)
    })
  })

  it('gives the compare page its own description and an absolute canonical address without the chosen watches (issue 102)', () => {
    const head = compareHead({ base: BASE })
    expect(head.title).toBe('Compare watches')
    expect(head.description).toBe('Compare up to three watches side by side. Ask Zeus Kicks about any piece you like.')
    expect(head.alternates).toEqual({ canonical: `${BASE}/compare` })
  })

  it('never puts a price in a title or description, even when the watch has a retail price', async () => {
    const page = await sampleWatch()
    const priced: WatchPage = {
      ...page,
      watch: {
        ...page.watch,
        retailPriceUsd: 12345,
        retailPriceOriginal: 11111,
        retailCurrency: 'EUR',
        retailPriceAsOfText: 'December 2026',
      },
    }
    const head = watchHead(priced, { base: BASE })
    for (const text of [head.title, head.description]) {
      expect(text).not.toMatch(/12345|11111|12,345|11,111|EUR|USD|\$|price/i)
    }
  })
})

describe('the noindex switch', () => {
  it('puts a noindex, nofollow robots tag on the hub, a brand and a watch while indexing is off', async () => {
    const heads = [
      hubHead({ base: BASE }),
      brandHead(await sampleBrand(), { base: BASE }),
      watchHead(await sampleWatch(), { base: BASE }),
    ]
    for (const head of heads) expect(head.robots).toBe('noindex, nofollow')
  })

  it('leaves the tag off every page once indexing is on', async () => {
    indexing.on = true
    const heads = [
      hubHead({ base: BASE }),
      brandHead(await sampleBrand(), { base: BASE }),
      watchHead(await sampleWatch(), { base: BASE }),
    ]
    for (const head of heads) expect('robots' in head).toBe(false)
  })

  it('reads the one switch, isIndexingOn(), when it is not told', async () => {
    indexing.on = false
    expect(hubHead({ base: BASE }).robots).toBe('noindex, nofollow')
    indexing.on = true
    expect('robots' in hubHead({ base: BASE })).toBe(false)
  })

  it('lets a caller state the switch for itself', () => {
    indexing.on = true
    expect(hubHead({ base: BASE, indexing: false }).robots).toBe('noindex, nofollow')
    indexing.on = false
    expect('robots' in hubHead({ base: BASE, indexing: true })).toBe(false)
  })
})

describe('JSON-LD', () => {
  const FORBIDDEN_KEYS = [
    'offers',
    'offer',
    'price',
    'priceCurrency',
    'lowPrice',
    'highPrice',
    'priceSpecification',
    'priceValidUntil',
    'availability',
    'aggregateOffer',
  ]

  function keysOf(value: unknown, found: string[] = []): string[] {
    if (Array.isArray(value)) value.forEach((item) => keysOf(item, found))
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        found.push(key)
        keysOf(inner, found)
      }
    }
    return found
  }

  it('describes a watch as a Product with its brand, reference and photos', async () => {
    const page = await sampleWatch()
    const data = watchJsonLd(page, { base: BASE }) as Record<string, unknown>
    expect(data['@context']).toBe('https://schema.org')
    expect(data['@type']).toBe('Product')
    expect(data.name).toBe('Sample Atelier Heritage No. 1')
    expect(data.url).toBe(`${BASE}/brands/sample-atelier/sample-atelier-001`)
    expect(data.brand).toEqual({ '@type': 'Brand', name: 'Sample Atelier' })
    expect(data.mpn).toBe('SA-001')
    expect(data.material).toBe('Steel')
    expect(data.description).toBe(watchHead(page, { base: BASE }).description)
    expect(data.image).toEqual(page.photos.map((photo) => photo.url))
  })

  it('never carries a price offer, even when the watch has a retail price', async () => {
    const page = await sampleWatch()
    const priced: WatchPage = {
      ...page,
      watch: { ...page.watch, retailPriceUsd: 12345, retailPriceOriginal: 11111, retailCurrency: 'EUR' },
    }
    const data = watchJsonLd(priced, { base: BASE })
    const keys = keysOf(data)
    for (const forbidden of FORBIDDEN_KEYS) expect(keys, `a ${forbidden} key`).not.toContain(forbidden)
    expect(JSON.stringify(data)).not.toMatch(/12345|11111|EUR/)
  })

  it('leaves out what a watch does not have, instead of writing null or empty text', async () => {
    const page = await sampleWatch()
    const bare: WatchPage = {
      ...page,
      photos: [],
      watch: { ...page.watch, reference: null, caseMaterial: null },
    }
    const data = watchJsonLd(bare, { base: BASE }) as Record<string, unknown>
    expect('mpn' in data).toBe(false)
    expect('image' in data).toBe(false)
    expect('material' in data).toBe(false)
    expect(JSON.stringify(data)).not.toMatch(/null|""/)
  })

  it('describes a brand page as a collection about the brand, with its site only when it is a safe web link', async () => {
    const page = await sampleBrand()
    const data = brandJsonLd(page, { base: BASE }) as { about: Record<string, unknown> } & Record<string, unknown>
    expect(data['@type']).toBe('CollectionPage')
    expect(data.url).toBe(`${BASE}/brands/sample-atelier`)
    expect(data.about).toEqual({
      '@type': 'Brand',
      name: 'Sample Atelier',
      url: 'https://example.com/sample-atelier',
    })

    const unsafe: BrandPage = { ...page, brand: { ...page.brand, website: 'javascript:alert(1)' } }
    const safe = brandJsonLd(unsafe, { base: BASE }) as { about: Record<string, unknown> }
    expect('url' in safe.about).toBe(false)
    expect(keysOf(brandJsonLd(page, { base: BASE }))).not.toContain('offers')
  })

  it('describes the hub as a collection page', () => {
    const data = hubJsonLd({ base: BASE }) as Record<string, unknown>
    expect(data['@type']).toBe('CollectionPage')
    expect(data.url).toBe(`${BASE}/`)
    expect(data.name).toBe(SITE_NAME)
  })

  it('writes JSON that can sit inside a script tag: no angle bracket and no line separator survives', () => {
    const hostile = {
      name: '</script><script>alert(1)</script>',
      note: `a${LINE_SEPARATOR}b${PARAGRAPH_SEPARATOR}c & d > e`,
    }
    const text = serializeJsonLd(hostile)
    expect(text).not.toContain('<')
    expect(text).not.toContain('>')
    expect(text).not.toContain('&')
    expect(text).not.toContain(LINE_SEPARATOR)
    expect(text).not.toContain(PARAGRAPH_SEPARATOR)
    expect(text.toLowerCase()).not.toContain('</script')
    expect(JSON.parse(text)).toEqual(hostile)
  })
})

describe('sitemap', () => {
  it('lists the hub, every active brand and every active watch, and nothing that is a draft', async () => {
    const entries = await getSitemapEntries()
    const list = buildSitemap(entries, { base: BASE, indexing: true })
    const urls = list.map((item) => item.url)
    expect(urls).toContain(`${BASE}/`)
    expect(urls).toContain(`${BASE}/brands/sample-atelier`)
    expect(urls).toContain(`${BASE}/brands/sample-maison`)
    expect(urls).toContain(`${BASE}/brands/sample-atelier/sample-atelier-030`)
    expect(urls).toContain(`${BASE}/brands/sample-maison/${entries.watches.find((w) => w.brandHandle === 'sample-maison')!.handle}`)
    expect(urls.length).toBe(1 + entries.brands.length + entries.watches.length)
    expect(urls.some((url) => url.includes('draft'))).toBe(false)
    expect(new Set(urls).size).toBe(urls.length)
  })

  it('gives each page the date it last changed, and the hub the newest of them', async () => {
    const entries = await getSitemapEntries()
    const list = buildSitemap(entries, { base: BASE, indexing: true })
    const brand = list.find((item) => item.url === `${BASE}/brands/sample-atelier`)
    expect(brand?.lastModified).toBe(entries.brands.find((b) => b.handle === 'sample-atelier')?.updatedAt)
    const newest = [...entries.brands, ...entries.watches].map((x) => x.updatedAt).sort().at(-1)
    expect(list[0].url).toBe(`${BASE}/`)
    expect(list[0].lastModified).toBe(newest)
  })

  it('lists nothing while indexing is off, so the list of pages is not handed out', async () => {
    const entries = await getSitemapEntries()
    expect(buildSitemap(entries, { base: BASE, indexing: false })).toEqual([])
    indexing.on = false
    expect(buildSitemap(entries, { base: BASE })).toEqual([])
    indexing.on = true
    expect(buildSitemap(entries, { base: BASE }).length).toBeGreaterThan(0)
  })

  it('gives the hub the newest date of any page, not the first or the oldest', () => {
    const list = buildSitemap(
      {
        brands: [
          { handle: 'a', updatedAt: '2026-12-02T00:00:00.000Z' },
          { handle: 'b', updatedAt: '2026-12-09T00:00:00.000Z' },
        ],
        watches: [{ brandHandle: 'a', handle: 'w', updatedAt: '2026-12-05T00:00:00.000Z' }],
      },
      { base: BASE, indexing: true },
    )
    expect(list[0]).toEqual({ url: `${BASE}/`, lastModified: '2026-12-09T00:00:00.000Z' })
  })

  it('leaves out a date that is not a date, and a hub date when no page has one', () => {
    const list = buildSitemap(
      { brands: [{ handle: 'a', updatedAt: 'last tuesday' }], watches: [] },
      { base: BASE, indexing: true },
    )
    expect(list).toEqual([{ url: `${BASE}/` }, { url: `${BASE}/brands/a` }])
  })

  it('leaves out a watch whose brand handle is not plain, even when its own handle is', () => {
    const list = buildSitemap(
      {
        brands: [],
        watches: [
          { brandHandle: 'Bad Handle', handle: 'ok', updatedAt: '2026-12-01T00:00:00.000Z' },
          { brandHandle: 'ok', handle: 'ok', updatedAt: '2026-12-01T00:00:00.000Z' },
        ],
      },
      { base: BASE, indexing: true },
    )
    expect(list.map((item) => item.url)).toEqual([`${BASE}/`, `${BASE}/brands/ok/ok`])
  })

  it('leaves out an entry that has no handle or a handle that is not plain', () => {
    const list = buildSitemap(
      {
        brands: [{ handle: '', updatedAt: '2026-12-01T00:00:00.000Z' }],
        watches: [{ brandHandle: 'ok', handle: '', updatedAt: '2026-12-01T00:00:00.000Z' }],
      },
      { base: BASE, indexing: true },
    )
    expect(list.map((item) => item.url)).toEqual([`${BASE}/`])
  })
})

describe('robots.txt', () => {
  it('refuses every crawler and names no sitemap while indexing is off', () => {
    expect(buildRobots({ base: BASE, indexing: false })).toEqual({ rules: { userAgent: '*', disallow: '/' } })
  })

  it('allows crawling and names the sitemap once indexing is on', () => {
    expect(buildRobots({ base: BASE, indexing: true })).toEqual({
      rules: { userAgent: '*', allow: '/' },
      sitemap: `${BASE}/sitemap.xml`,
    })
  })
})

describe('the route files', () => {
  it('src/app/sitemap.ts answers with the active pages when indexing is on, and with nothing when it is off', async () => {
    vi.stubEnv('ZI_PUBLIC_URL', BASE)
    indexing.on = true
    const entries = await getSitemapEntries()
    const on = await sitemapRoute()
    expect(on.length).toBe(1 + entries.brands.length + entries.watches.length)
    expect(on[0].url).toBe(`${BASE}/`)
    indexing.on = false
    expect(await sitemapRoute()).toEqual([])
  })

  it('builds the sitemap when asked, never frozen at build time', () => {
    expect(sitemapDynamic).toBe('force-dynamic')
  })

  it('src/app/robots.ts follows the same switch and the same public address', () => {
    vi.stubEnv('ZI_PUBLIC_URL', BASE)
    indexing.on = false
    expect(robotsRoute()).toEqual({ rules: { userAgent: '*', disallow: '/' } })
    indexing.on = true
    expect(robotsRoute()).toEqual({ rules: { userAgent: '*', allow: '/' }, sitemap: `${BASE}/sitemap.xml` })
  })
})

describe('text helpers', () => {
  it('tidies white space', () => {
    expect(tidy('  a \n\t b  ')).toBe('a b')
    expect(isBlank(null)).toBe(true)
    expect(isBlank(undefined)).toBe(true)
    expect(isBlank(' \n ')).toBe(true)
    expect(isBlank('x')).toBe(false)
  })

  it('leaves text that fits, and tidies it', () => {
    expect(clip('  a   b  ', 10)).toBe('a b')
    expect(clip('exactly10!', 10)).toBe('exactly10!')
  })

  it('cuts at the last whole word and adds an ellipsis', () => {
    expect(clip('alpha beta gamma delta', 12)).toBe(`alpha beta${ELLIPSIS}`)
    // The room ends in the middle of "gamma", so the whole word goes.
    expect(clip('alpha beta gamma delta', 14)).toBe(`alpha beta${ELLIPSIS}`)
  })

  it('cuts inside a long word when there is no good place to cut before it', () => {
    expect(clip('abcdefghijklmnopqrstuvwxyz', 10)).toBe(`abcdefghi${ELLIPSIS}`)
    expect(clip('ab cdefghijklmnopqrstuvwxyz', 12)).toBe(`ab cdefghij${ELLIPSIS}`)
  })

  it('drops punctuation left dangling at the cut', () => {
    expect(clip('alpha beta, gamma delta', 12)).toBe(`alpha beta${ELLIPSIS}`)
    expect(clip('alpha beta - gamma delta', 13)).toBe(`alpha beta${ELLIPSIS}`)
  })

  it('never returns more than the room it was given', () => {
    const text = 'The quick brown fox jumps over the lazy dog, and then keeps running. '.repeat(4)
    for (let max = 1; max <= 80; max += 1) expect(clip(text, max).length).toBeLessThanOrEqual(max)
  })
})

describe('the hub page in the sample data', () => {
  it('has a head built from the same pieces', async () => {
    const hub = await getHub()
    expect(hub.brands.length).toBeGreaterThan(0)
    const head = hubHead({ base: BASE })
    expect(head.title).toBe(`Independent watch brands | ${SITE_NAME}`)
    expect(head.alternates.canonical).toBe(`${BASE}/`)
  })
})

describe('the source', () => {
  // The price rule is also checked on what the builders return (above). This reads the code itself, ignoring comments,
  // so an offer cannot be added later and left switched off.
  const folder = join(process.cwd(), 'src', 'lib', 'seo')
  const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  it('has no offers, price, currency or availability anywhere in src/lib/seo', () => {
    const files = readdirSync(folder).filter((name) => name.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(3)
    for (const name of files) {
      const code = stripComments(readFileSync(join(folder, name), 'utf8'))
      expect(code, name).not.toMatch(/\boffers?\b|priceCurrency|lowPrice|highPrice|availability|retailPrice|retailCurrency/)
    }
  })
})
