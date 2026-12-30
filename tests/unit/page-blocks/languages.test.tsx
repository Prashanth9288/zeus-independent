// @vitest-environment jsdom
// B-6.11 (PRD PUB-16): the watch page and the legal lines in Arabic, French and Hindi, the languages the owner chose on
// 30 Dec 2026 (AP-40). Person A's language list (src/lib/seo/languages.ts) is still empty, so these tests switch the
// three languages on themselves, the way Person A's own test does (tests/unit/pages/languages.test.tsx), and give
// Person A's blocks on the page (the currency switch) a marked copy of their English words ("¤"), which Person A
// translates in A-6.8. Every other word on the page must be translated; brand names, titles, references, credits,
// amounts and other stored facts are data. Made-up sample data only.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const { LanguageProvider } = await import('@/components/ui/language')
const { CURRENCY_STRINGS } = await import('@/features/currency-switcher/strings')
const { EnquiryButtons, SellButton } = await import('@/features/enquiry')
const { ENQUIRY_STRINGS } = await import('@/features/enquiry/strings')
const { LegalFooter, LegalNotice, PhotoCredit, UnverifiedMarker } = await import('@/features/legal')
const { LEGAL_REVIEW, LEGAL_STRINGS, legalFingerprint, waitingForCounsel } = await import('@/features/legal/strings')
const { WatchDetail, WatchSheet, ValueChart } = await import('@/features/watch-detail')
const { WATCH_STRINGS, watchWord } = await import('@/features/watch-detail/strings')
const { specRows } = await import('@/features/watch-detail')
const { underRetailLine } = await import('@/features/brand-gallery')
const { allLanguages, EXTRA_LANGUAGES } = await import('@/lib/seo/languages')

/** What Person A's list holds today, before these tests add anything: the languages that are really switched on. */
const SWITCHED_ON = allLanguages().map((language) => language.code)

/** The owner's three languages (AP-40), as Person A is asked to add them (issue for A, B-6.11). */
const OURS = [
  { code: 'ar', name: 'العربية', dir: 'rtl' as const, locale: 'ar-AE' },
  { code: 'fr', name: 'Français', dir: 'ltr' as const, locale: 'fr-FR' },
  { code: 'hi', name: 'हिन्दी', dir: 'ltr' as const, locale: 'hi-IN' },
]
const CODES = OURS.map((language) => language.code)
const REGISTRIES = {
  watch: WATCH_STRINGS,
  legal: LEGAL_STRINGS,
  enquiry: ENQUIRY_STRINGS,
} as Record<string, Record<string, unknown>>

// ---------------------------------------------------------------------------------------------------------------------
// Sample page: every row, line and link of the watch page is filled, so every word is drawn.

const photo = {
  url: 'https://cdn.shopify.com/s/files/sample/one.jpg',
  alt: 'Sample Atelier Heritage, dial side',
  credit: 'Sample Atelier archive',
  sourceUrl: 'https://example.com/photos/one',
  position: 1,
  fillFrame: false,
}
const card = (handle: string, title: string, reference: string | null) => ({
  handle,
  brandHandle: 'sample-atelier',
  brandName: 'Sample Atelier',
  title,
  subtitle: null,
  reference,
  collectionHandle: null,
  editionType: 'limited' as const,
  productionStatus: 'in_production' as const,
  audience: 'unspecified' as const,
  photo: null,
})
function samplePage(over: Partial<WatchPage> = {}): WatchPage {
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
      referenceCount: 3,
      underRetail: true,
      underRetailVerified: true,
      stockUrl: 'https://zeuskicks.com/collections/sample-atelier',
    },
    watch: {
      ...card('sample-atelier-001', 'Heritage No. 1', 'SA-001'),
      photo,
      modelKey: 'SA-HERITAGE',
      lastChecked: '2026-12-01',
      caseMaterial: 'Steel',
      caseDiameterMm: 39,
      caseDiameterText: null,
      caseText: null,
      thicknessMm: 10.5,
      dialColour: 'Blue',
      strap: 'Leather',
      movement: 'Manual winding',
      calibre: 'SA-1',
      powerReserveH: 72,
      waterResistanceM: 50,
      complications: 'Small seconds',
      limitedTo: 50,
      yearIntroduced: 2019,
      yearDiscontinued: 2024,
      yearText: null,
      description: 'A made-up watch for the tests.',
      retailPriceUsd: 12500,
      retailPriceOriginal: null,
      retailCurrency: null,
      retailPriceAsOfText: 'March 2026',
      retailSourceUrl: 'https://example.com/retail',
    },
    photos: [photo],
    otherVersions: [card('sample-atelier-002', 'Heritage No. 2', 'SA-002')],
    marketNote: {
      lowUsd: 31600,
      highUsd: 44000,
      date: '2026-12-02',
      basis: 'dealer_listings',
      sources: ['https://example.com/a', 'https://example.com/b'],
      position: 'above',
      scope: 'model',
    },
    valueHistory: [
      { year: 2021, usd: 9000 },
      { year: 2025, usd: 14000 },
    ],
    ...over,
  }
}
const full = samplePage()
// The other shapes of the estimate line and the rows: one end only, a model open since a year, an undated retail price.
const lowOnly = samplePage({
  marketNote: { ...full.marketNote!, highUsd: null, scope: 'reference' },
})
const highOnly = samplePage({
  marketNote: { ...full.marketNote!, lowUsd: null, position: 'below' },
  watch: {
    ...full.watch,
    yearDiscontinued: null,
    retailPriceAsOfText: null,
    limitedTo: 1,
    powerReserveH: 1,
  },
})
const PAGES = { full, lowOnly, highOnly }

// The stored facts of the sample: they are data and are never translated.
const DATA = new Set([
  'Sample Atelier',
  'Heritage No. 1',
  'Heritage No. 2',
  'Sample Atelier Heritage No. 1',
  'Heritage No. 2 (SA-002)',
  '(SA-002)',
  'SA-001',
  'SA-1',
  'Steel',
  'Blue',
  'Leather',
  'Manual winding',
  'Small seconds',
  'A made-up watch for the tests.',
  'March 2026',
  'Sample Atelier archive',
  'Sample Atelier Heritage, dial side',
])
/** An amount in a currency (a number and a currency code), or a year and an amount in the chart: the same in every language. */
const AMOUNT = /^(\d{4}: )?[A-Z]{3}\s[\d,.]+$/
/** A figure with a unit that every language writes the same way here. */
const SAME_FIGURE = /^[\d.,]+ (mm|m)$/
/**
 * Words that are the right word in that language and are spelt as in English. Checked by hand; nothing else may be.
 * French: "source", "Calibre" and "Complications" are the French words.
 */
const SAME_WORD: Record<string, string[]> = {
  ar: [],
  fr: ['source', 'source 1', 'source 2', 'Calibre', 'Complications'],
  hi: [],
}

const isData = (text: string) =>
  DATA.has(text) ||
  !/\p{L}/u.test(text) ||
  AMOUNT.test(text) ||
  SAME_FIGURE.test(text) ||
  text.includes('¤')

/** A page under /<code>/: Person A's layout puts LanguageProvider around it (src/app/(frontend)/[lang]/layout.tsx). */
const inLanguage = (code: string, element: React.ReactElement) => <LanguageProvider lang={code}>{element}</LanguageProvider>

const draw = (element: React.ReactElement) => {
  const page = document.createElement('div')
  page.innerHTML = renderToStaticMarkup(element)
  return page
}
/** Every text a visitor or a screen reader meets: text nodes (including the chart's titles) and aria-labels. */
function texts(page: HTMLElement): string[] {
  const found: string[] = []
  const walk = document.createTreeWalker(page, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const text = walk.currentNode.textContent?.trim()
    if (text) found.push(text)
  }
  for (const element of page.querySelectorAll('[aria-label]'))
    found.push(element.getAttribute('aria-label')!.trim())
  return found
}
const flat = (page: HTMLElement) => (page.textContent ?? '').replace(/\s+/g, ' ')

/** The texts of the translated page that are also on the English page and are not data: words nobody translated. */
function untranslated(code: string, translated: HTMLElement, english: HTMLElement): string[] {
  const inEnglish = new Set(texts(english))
  return texts(translated).filter(
    (text) => inEnglish.has(text) && !isData(text) && !SAME_WORD[code].includes(text),
  )
}

/** Every English sentence or phrase (two words or more) of our string files, for a check by substring. */
function englishPhrases(value: unknown): string[] {
  if (typeof value === 'string') return value.trim().includes(' ') ? [value.trim()] : []
  if (Array.isArray(value)) return value.flatMap(englishPhrases)
  if (value && typeof value === 'object') return Object.values(value).flatMap(englishPhrases)
  return []
}
const ENGLISH_PHRASES = Object.values(REGISTRIES).flatMap((registry) => englishPhrases(registry.en))

/** 2 December 2026 in each language, as a reader of it writes the date. */
const DECEMBER_2: Record<string, string> = { ar: '2 ديسمبر 2026', fr: '2 décembre 2026', hi: '2 दिसंबर 2026' }

/**
 * Words of a language that are spelt exactly as in English and are right: checked by hand. French uses the same word
 * for "source", "Calibre", "Complications", "Photo" and writes "39 mm" and "50 m" the same. Marks without letters (the
 * comma, the list separator) are not compared here; Arabic's own comma is checked below.
 */
const SAME_AS_ENGLISH: Record<string, string[]> = {
  ar: [],
  fr: [
    'legal/source',
    'watch/source',
    'watch/sourceNumber',
    'watch/specs.calibre',
    'watch/specs.complications',
    'watch/mm',
    'watch/metres',
    'watch/layout.photo',
  ],
  hi: [],
}

/** Every word of the string files, by name; a word with figures is given sample figures. */
function wordsOf(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (typeof value === 'function') return [[path, String((value as (...a: unknown[]) => unknown)(3, 5))]]
  if (Array.isArray(value)) return value.flatMap((entry, n) => wordsOf(entry, `${path}.${n}`))
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, entry]) => wordsOf(entry, path ? `${path}.${key}` : key))
  return []
}

/** The words of ar, fr and hi that are the same as the English word of the same name and are not on the list above. */
function untranslatedWords(): string[] {
  const found: string[] = []
  for (const [name, registry] of Object.entries(REGISTRIES)) {
    const english = new Map(wordsOf(registry.en))
    for (const code of CODES) {
      for (const [path, word] of wordsOf(registry[code])) {
        if (!/\p{L}/u.test(word) || english.get(path) !== word) continue
        if (!SAME_AS_ENGLISH[code].includes(`${name}/${path}`)) found.push(`${name}/${code}/${path}`)
      }
    }
  }
  return found
}

/** The shape of a strings object: its names, nested, with the kind of each value (and a list's length). */
function shape(value: unknown): unknown {
  if (typeof value === 'function') return 'function'
  if (typeof value === 'string') return 'string'
  if (Array.isArray(value)) return value.map(shape)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, shape((value as Record<string, unknown>)[key])]),
    )
  }
  return typeof value
}

function marked<T>(value: T): T {
  if (typeof value === 'string') return `¤${value}` as T
  if (typeof value === 'function')
    return ((...args: unknown[]) => `¤${(value as (...a: unknown[]) => string)(...args)}`) as T
  return Object.fromEntries(
    Object.entries(value as object).map(([key, entry]) => [key, marked(entry)]),
  ) as T
}

// ---------------------------------------------------------------------------------------------------------------------

describe('every language has every word, and none is switched on before counsel has approved its legal lines', () => {
  it('each string file has exactly the names and kinds of the English one', () => {
    for (const [name, registry] of Object.entries(REGISTRIES)) {
      for (const code of CODES)
        expect(shape(registry[code]), `${name}/${code}`).toEqual(shape(registry.en))
    }
  })

  it('no translated word is left empty, except the empty ends of the estimate words', () => {
    const empty = (value: unknown, path: string): string[] => {
      if (typeof value === 'string')
        return value.trim() === '' && !/\.(lead|tail)$/.test(path) ? [path] : []
      if (value && typeof value === 'object')
        return Object.entries(value).flatMap(([key, entry]) => empty(entry, `${path}.${key}`))
      return []
    }
    for (const [name, registry] of Object.entries(REGISTRIES)) {
      for (const code of CODES) expect(empty(registry[code], `${name}/${code}`)).toEqual([])
    }
  })

  it('every language that is switched on has our words, and counsel has approved its legal lines (AP-25)', () => {
    for (const code of SWITCHED_ON) {
      for (const [name, registry] of Object.entries(REGISTRIES))
        expect(registry[code], `${name}/${code}`).toBeDefined()
    }
    // A language whose legal lines are still a draft must not be switched on in src/lib/seo/languages.ts. When counsel
    // approves them in writing, set its line in LEGAL_REVIEW (src/features/legal/strings/index.ts) to 'approved'.
    expect(
      waitingForCounsel(SWITCHED_ON),
      'switched on before counsel approved the translated legal lines',
    ).toEqual([])
  })

  it('the counsel check names every language that is not approved, and never English', () => {
    expect(LEGAL_REVIEW).toEqual({ ar: { status: 'draft' }, fr: { status: 'draft' }, hi: { status: 'draft' } })
    expect(waitingForCounsel(['en', 'ar', 'fr', 'hi', 'de'])).toEqual(['ar', 'fr', 'hi', 'de'])
    expect(waitingForCounsel(['en'])).toEqual([])
    // Names that every object has are not languages.
    expect(waitingForCounsel(['constructor', 'toString'])).toEqual(['constructor', 'toString'])
  })

  it('an approval holds only for the text counsel saw: a later change to the translation or the English undoes it', () => {
    const approved = (fingerprint: string) => ({ ar: { status: 'approved' as const, approvedOn: '2027-01-10', fingerprint } })
    expect(waitingForCounsel(['ar'], approved(legalFingerprint('ar')))).toEqual([])
    expect(waitingForCounsel(['ar'], approved('00000000'))).toEqual(['ar'])
    // The fingerprint covers both the translation and the English it was made from.
    const before = legalFingerprint('ar')
    const original = LEGAL_STRINGS.ar.dutiesNotice
    try {
      ;(LEGAL_STRINGS.ar as { dutiesNotice: string }).dutiesNotice = `${original} `
      expect(legalFingerprint('ar')).not.toBe(before)
    } finally {
      ;(LEGAL_STRINGS.ar as { dutiesNotice: string }).dutiesNotice = original
    }
    const english = LEGAL_STRINGS.en.dutiesNotice
    try {
      ;(LEGAL_STRINGS.en as { dutiesNotice: string }).dutiesNotice = `${english} `
      expect(legalFingerprint('ar')).not.toBe(before)
    } finally {
      ;(LEGAL_STRINGS.en as { dutiesNotice: string }).dutiesNotice = english
    }
    expect(legalFingerprint('ar')).toBe(before)
  })

  it('every word of each language differs from the English, except words checked by hand to be the same', () => {
    expect(untranslatedWords()).toEqual([])
    // Arabic writes its own comma between the retail-price label and its date, and between listed words.
    expect(WATCH_STRINGS.ar.comma).toBe('، ')
    expect(WATCH_STRINGS.ar.layout.listSeparator).toBe('، ')
  })

  it('that word check finds a word left in English, a word with figures included', () => {
    const original = WATCH_STRINGS.fr.basedOn
    try {
      ;(WATCH_STRINGS.fr as { basedOn: unknown }).basedOn = WATCH_STRINGS.en.basedOn
      expect(untranslatedWords()).toEqual(['watch/fr/basedOn'])
    } finally {
      ;(WATCH_STRINGS.fr as { basedOn: unknown }).basedOn = original
    }
  })

  it('the legal translations are marked as drafts for counsel at the top of their files', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    for (const code of CODES) {
      const body = readFileSync(
        join(process.cwd(), 'src/features/legal/strings', `${code}.ts`),
        'utf8',
      )
      expect(body.split('\n')[0]).toBe(
        '// DRAFT translation — must be reviewed by counsel (AP-25) before this language is switched on.',
      )
    }
  })
})

describe('with Arabic, French and Hindi switched on', () => {
  const added: string[] = []
  const markedCurrency: string[] = []
  beforeAll(() => {
    for (const language of OURS) {
      if (EXTRA_LANGUAGES.some((on) => on.code === language.code)) continue
      EXTRA_LANGUAGES.push(language)
      added.push(language.code)
    }
    // Person A's currency words in these languages arrive with A-6.8; until then a marked copy of the English.
    for (const code of CODES) {
      if (CURRENCY_STRINGS[code]) continue
      CURRENCY_STRINGS[code] = marked(CURRENCY_STRINGS.en)
      markedCurrency.push(code)
    }
  })
  afterAll(() => {
    for (const code of added) {
      const at = EXTRA_LANGUAGES.findIndex((language) => language.code === code)
      if (at >= 0) EXTRA_LANGUAGES.splice(at, 1)
    }
    for (const code of markedCurrency) delete CURRENCY_STRINGS[code]
  })

  describe.each(CODES)('%s', (code) => {
    const legal = () => LEGAL_STRINGS[code]

    it.each(Object.entries(PAGES))(
      'the watch page (%s) shows the disclaimer, the written-quote line and the duties notice translated',
      (_, page) => {
        const drawn = draw(inLanguage(code, <WatchDetail page={page} />))
        const all = texts(drawn)
        for (const line of [
          legal().estimateDisclaimer,
          legal().writtenQuoteLine,
          legal().dutiesNotice,
          legal().dealerNotice,
        ]) {
          expect(all).toContain(line)
        }
        expect(flat(drawn)).not.toContain(LEGAL_STRINGS.en.estimateDisclaimer)
      },
    )

    it.each(Object.entries(PAGES))('the watch page (%s) has no untranslated word', (_, page) => {
      const translated = draw(inLanguage(code, <WatchDetail page={page} />))
      const english = draw(<WatchDetail page={page} />)
      expect(untranslated(code, translated, english)).toEqual([])
      const words = flat(translated)
      expect(ENGLISH_PHRASES.filter((phrase) => words.includes(phrase))).toEqual([])
    })

    it('the watch page writes its dates in the language, with the digits as they are', () => {
      const words = flat(draw(inLanguage(code, <WatchDetail page={full} />)))
      // From the strings file, not Intl: the server and every browser must write the same words (hydration).
      expect(words).toContain(DECEMBER_2[code])
      expect(words).not.toContain('December')
    })

    it('the footer shows the three lines and the promises translated, and marks its own language and direction', () => {
      const drawn = draw(
        <LanguageProvider lang={code}>
          <LegalFooter />
        </LanguageProvider>,
      )
      const footer = drawn.querySelector('footer')!
      expect(footer.getAttribute('lang')).toBe(code)
      expect(footer.getAttribute('dir')).toBe(code === 'ar' ? 'rtl' : 'ltr')
      const all = texts(footer)
      for (const line of [
        legal().estimateDisclaimer,
        legal().writtenQuoteLine,
        legal().dutiesNotice,
      ])
        expect(all).toContain(line)
      expect([...footer.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        ...legal().trustPromises,
      ])
      expect(untranslated(code, drawn, draw(<LegalFooter />))).toEqual([])
      expect(ENGLISH_PHRASES.filter((phrase) => flat(drawn).includes(phrase))).toEqual([])
    })

    it('the blocks on Person A brand pages follow the page language with no new prop', () => {
      const blocks = (
        <>
          <LegalNotice />
          <PhotoCredit
            credit="Sample Atelier archive"
            sourceUrl="https://example.com/photos/one"
            watchHandle="sample-atelier-001"
          />
          <UnverifiedMarker />
          <SellButton brand={{ handle: 'sample-atelier', name: 'Sample Atelier' }} />
          <EnquiryButtons watch={full.watch} />
        </>
      )
      const drawn = draw(<LanguageProvider lang={code}>{blocks}</LanguageProvider>)
      const all = texts(drawn)
      expect(all).toContain(legal().dealerNotice)
      expect(all).toContain(`(${legal().unverifiedMarker})`)
      expect(all).toContain(ENQUIRY_STRINGS[code].sell)
      expect(all).toContain(ENQUIRY_STRINGS[code].enquire)
      expect(all).toContain(ENQUIRY_STRINGS[code].quote)
      expect(untranslated(code, drawn, draw(blocks))).toEqual([])
    })

    it('the detail sheet and the value chart are in the language', () => {
      const sheet = draw(
        <LanguageProvider lang={code}>
          <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1">
            <ValueChart points={full.valueHistory!} />
          </WatchSheet>
        </LanguageProvider>,
      )
      expect(texts(sheet)).toContain(WATCH_STRINGS[code].close)
      expect(texts(sheet)).toContain(WATCH_STRINGS[code].chartCaption)
      const english = draw(
        <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1">
          <ValueChart points={full.valueHistory!} />
        </WatchSheet>,
      )
      expect(untranslated(code, sheet, english)).toEqual([])
    })
  })

  it('a check that would miss nothing: an English word left on a page is found', () => {
    const english = draw(<WatchDetail page={full} />)
    const translated = draw(
      <div>
        {inLanguage('fr', <WatchDetail page={full} />)}
        <p>Retail price:</p>
      </div>,
    )
    expect(untranslated('fr', translated, english)).toEqual(['Retail price:'])
  })
})

describe('English stays as it was', () => {
  it('the compare table still gets every specification row in English (specRows)', () => {
    expect(specRows(full.watch)).toEqual([
      ['Reference', 'SA-001'],
      ['Case', 'Steel'],
      ['Diameter', '39 mm'],
      ['Thickness', '10.5 mm'],
      ['Dial', 'Blue'],
      ['Strap or bracelet', 'Leather'],
      ['Movement', 'Manual winding'],
      ['Calibre', 'SA-1'],
      ['Power reserve', '72 hours'],
      ['Water resistance', '50 m'],
      ['Complications', 'Small seconds'],
      ['Edition', 'Limited to 50 pieces'],
      ['Years', '2019 to 2024'],
    ])
    const open = { ...full.watch, yearDiscontinued: null, yearText: null, limitedTo: 1, reference: null }
    const rows = Object.fromEntries(specRows(open))
    expect(rows['Reference']).toBeNull()
    expect(rows['Edition']).toBe('Limited to 1 piece')
    expect(rows['Years']).toBe('Since 2019')
  })

  it('the under-retail words are the ones of the one rule that decides them (underRetailLine)', () => {
    expect(underRetailLine(full.watch, full.brand)).toBe(WATCH_STRINGS.en.underRetail)
  })

  it('a word name that is not in the strings gives nothing, never a value from Object', () => {
    for (const name of ['position.constructor', 'position.__proto__', 'position.toString', 'nothing.at.all'])
      expect(watchWord(WATCH_STRINGS.en, name as never)).toBe('')
  })
  it('the watch page is the same with no language, with English and with a language we do not have', () => {
    for (const page of Object.values(PAGES)) {
      const plain = renderToStaticMarkup(<WatchDetail page={page} />)
      expect(renderToStaticMarkup(inLanguage('en', <WatchDetail page={page} />))).toBe(plain)
      expect(renderToStaticMarkup(inLanguage('xx', <WatchDetail page={page} />))).toBe(plain)
      expect(plain).toContain(LEGAL_STRINGS.en.estimateDisclaimer)
    }
  })

  it('the footer outside any language, and in a language that is not switched on, is English with no language mark', () => {
    for (const element of [
      <LegalFooter key="plain" />,
      <LanguageProvider key="xx" lang="xx">
        <LegalFooter />
      </LanguageProvider>,
    ]) {
      const footer = draw(element).querySelector('footer')!
      expect(footer.hasAttribute('lang')).toBe(false)
      expect(footer.hasAttribute('dir')).toBe(false)
      expect(texts(footer)).toContain(LEGAL_STRINGS.en.writtenQuoteLine)
    }
  })

  it('the English legal words are the approved sentences of wording.ts, not copies', async () => {
    const wording = await import('@/features/legal/wording')
    expect(LEGAL_STRINGS.en.estimateDisclaimer).toBe(wording.ESTIMATE_DISCLAIMER)
    expect(LEGAL_STRINGS.en.writtenQuoteLine).toBe(wording.WRITTEN_QUOTE_LINE)
    expect(LEGAL_STRINGS.en.dutiesNotice).toBe(wording.DUTIES_NOTICE)
    expect(LEGAL_STRINGS.en.dealerNotice).toBe(wording.DEALER_NOTICE)
    expect(LEGAL_STRINGS.en.trustPromises).toBe(wording.TRUST_PROMISES)
    expect(LEGAL_STRINGS.en.retailPriceLabel).toBe(wording.RETAIL_PRICE_LABEL)
    expect(LEGAL_STRINGS.en.undatedPrice).toBe(wording.UNDATED_PRICE)
    expect(LEGAL_STRINGS.en.unverifiedMarker).toBe(wording.UNVERIFIED_MARKER)
    expect(LEGAL_STRINGS.en.modelScopeLabel).toBe(wording.MODEL_SCOPE_LABEL)
  })

  it('the enquiry blocks still write the English labels of the strings file', () => {
    const words = texts(
      draw(
        <>
          <EnquiryButtons watch={full.watch} />
          <SellButton watch={full.watch} />
        </>,
      ),
    )
    for (const label of Object.values(ENQUIRY_STRINGS.en)) expect(words).toContain(label)
  })
})
