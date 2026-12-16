import { describe, expect, it } from 'vitest'

import {
  applyRangeRule,
  buildMarketNote,
  isModelCodeBrand,
  medianOf,
  MIN_LISTING_USD,
  MIXED_VARIANT_RATIO,
  MODEL_SCOPE_LABEL,
  NO_DATA_RETRY_DAYS,
  positionAgainstRetail,
  roundToHundred,
  type Listing,
  type MarketNoteInput,
} from '@/domain/market-note'

// PIPE-5, PRD 8.3: the market-note rules engine. Made-up test values only.

const TODAY = '2026-12-16'
let counter = 0
const listing = (priceUsd: number, extra: Partial<Listing> = {}): Listing => ({
  reference: '5711/1A-010',
  modelKey: 'nautilus',
  priceUsd,
  url: `https://dealer.example.com/listing/${++counter}`,
  seenOn: '2026-12-15',
  ...extra,
})
const watch = (extra: Partial<MarketNoteInput['watch']> = {}): MarketNoteInput['watch'] => ({
  reference: '5711/1A-010',
  modelKey: 'nautilus',
  brandHandle: 'armin-strom',
  retailUsd: 100_000,
  retailSourceUrl: 'https://brand.example.com/5711',
  retailCheckedOn: '2026-11-01',
  ...extra,
})
const run = (listings: Listing[], w: Partial<MarketNoteInput['watch']> = {}, today = TODAY) =>
  buildMarketNote({ watch: watch(w), listings, today })

describe('rule 1: only matching listings', () => {
  it('drops a listing with another reference and logs why', () => {
    const other = listing(500_000, { reference: '5712/1A-001' })
    const { note, log } = run([listing(100_000), listing(102_000), other])
    expect(note?.dataPoints).toBe(2)
    expect(note?.sources).not.toContain(other.url)
    expect(log.dropped).toContainEqual({ url: other.url, reason: 'reference_mismatch' })
  })
  it('drops a listing with another model and logs why', () => {
    const other = listing(500_000, { modelKey: 'aquanaut' })
    const { note, log } = run([listing(100_000), listing(102_000), other])
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped).toContainEqual({ url: other.url, reason: 'model_mismatch' })
  })
  it('drops a listing that has no reference', () => {
    const noRef = listing(100_000, { reference: null })
    const { note, log } = run([listing(100_000), listing(101_000), noRef])
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped).toEqual([{ url: noRef.url, reason: 'reference_mismatch' }])
  })
  it('the model key is optional: a listing without one is kept when its reference matches', () => {
    const noModel = listing(102_000, { modelKey: null })
    const { note, log } = run([listing(100_000), listing(101_000), noModel])
    expect(note?.dataPoints).toBe(3)
    expect(note?.sources).toContain(noModel.url)
    expect(log.dropped).toEqual([])
  })
  it.each([null, '', ' - '])(
    'a watch without a model key (%j) is matched on the reference alone',
    (modelKey) => {
      const { note, log } = run(
        [listing(100_000, { modelKey: 'aquanaut' }), listing(101_000, { modelKey: null })],
        { modelKey },
      )
      expect(note).toMatchObject({ dataPoints: 2, scope: 'reference' })
      expect(log.outcome).toBe('range')
    },
  )
  it('matches a reference written with other spacing, case or punctuation', () => {
    const { note } = run([
      listing(100_000, { reference: ' 5711-1a 010 ' }),
      listing(101_000, { modelKey: 'NAUTILUS' }),
    ])
    expect(note?.dataPoints).toBe(2)
  })
  it('drops a listing whose shown retail differs from the watch retail (another variant)', () => {
    const variant = listing(150_000, { shownRetailUsd: 140_000 })
    const { note, log } = run([
      listing(100_000, { shownRetailUsd: 100_000 }),
      listing(102_000),
      variant,
    ])
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped).toContainEqual({ url: variant.url, reason: 'retail_differs' })
  })
  it('drops a listing whose shown retail is 3% off; exactly 2% off is the same retail', () => {
    const off3 = listing(100_000, { shownRetailUsd: 103_000 })
    const off2 = listing(100_000, { shownRetailUsd: 98_000 })
    const { note, log } = run([listing(101_000), off2, off3])
    expect(note?.sources).toContain(off2.url)
    expect(log.dropped).toEqual([{ url: off3.url, reason: 'retail_differs' }])
  })
  it('keeps a listing whose shown retail is within 2% (currency rounding)', () => {
    const { note } = run([
      listing(100_000, { shownRetailUsd: 101_500 }),
      listing(102_000, { shownRetailUsd: null }),
    ])
    expect(note?.dataPoints).toBe(2)
  })
  it.each([
    'http://dealer.example.com/a',
    'ftp://dealer.example.com/a',
    'dealer.example.com/a',
    'https://localhost/a',
    'https://wa.me/123',
    '',
  ])('drops a listing whose link is not an https web link: %s', (url) => {
    const bad = listing(100_000, { url })
    const { note, log } = run([listing(100_000), listing(101_000), bad])
    expect(note?.dataPoints).toBe(2)
    expect(note?.sources).not.toContain(url)
    expect(log.dropped).toContainEqual({ url, reason: 'not_web_link' })
  })
  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY, 1, 49, 99, 99.99])(
    'drops a listing with an unusable price: %s',
    (price) => {
      const { note, log } = run([listing(100_000), listing(101_000), listing(price)])
      expect(note?.dataPoints).toBe(2)
      expect(log.dropped.map((d) => d.reason)).toEqual(['bad_price'])
    },
  )
  it('a listing of exactly MIN_LISTING_USD (100) is kept', () => {
    expect(MIN_LISTING_USD).toBe(100)
    const { note } = run([listing(100), listing(150)], { retailUsd: null })
    expect(note).toMatchObject({ lowUsd: 100, highUsd: 200, dataPoints: 2 })
  })
  it('keeps a listing seen on the lookup day itself, or with no seen-on day', () => {
    const sameDay = listing(100_000, { seenOn: TODAY })
    const undated: Listing = { ...listing(101_000), seenOn: undefined }
    const { note, log } = run([sameDay, undated, listing(102_000, { seenOn: null })])
    expect(note?.dataPoints).toBe(3)
    expect(log.dropped).toEqual([])
  })
  it('drops a listing seen after today or with no real date', () => {
    const { note, log } = run([
      listing(100_000),
      listing(101_000),
      listing(100_000, { seenOn: '2026-12-18' }),
      listing(100_000, { seenOn: '2026-02-30' }),
      listing(100_000, { seenOn: 'yesterday' }),
    ])
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped.map((d) => d.reason)).toEqual(['bad_seen_on', 'bad_seen_on', 'bad_seen_on'])
  })
  it('counts the same link once', () => {
    const a = listing(100_000)
    const { note, log } = run([a, { ...a }, listing(101_000)])
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped).toContainEqual({ url: a.url, reason: 'duplicate_link' })
  })
})

describe('rule 2: the range', () => {
  it('with exactly 5 listings drops the single lowest and single highest', () => {
    const prices = [90_000, 95_000, 100_000, 105_000, 130_000]
    const items = prices.map((p) => listing(p))
    const { note } = run(items)
    expect(note).toMatchObject({
      lowUsd: 95_000,
      highUsd: 105_000,
      dataPoints: 3,
      basis: 'dealer_listings',
    })
    expect(note?.sources).toEqual([items[1].url, items[2].url, items[3].url])
  })
  it('drops only one of two equal lowest prices', () => {
    const r = applyRangeRule([90, 90, 100, 110, 120].map((p) => ({ priceUsd: p * 1000 })))
    expect(r.used.map((l) => l.priceUsd)).toEqual([90_000, 100_000, 110_000])
  })
  it('with 4 listings keeps them all (no trimming below five)', () => {
    const { note } = run([90_000, 95_000, 105_000, 130_000].map((p) => listing(p)))
    expect(note).toMatchObject({ lowUsd: 90_000, highUsd: 130_000, dataPoints: 4 })
  })
  it('with 2 listings the range is their low to high', () => {
    const { note } = run([listing(104_000), listing(98_000)])
    expect(note).toMatchObject({ lowUsd: 98_000, highUsd: 104_000, dataPoints: 2 })
  })
  it('rounds each end to the nearest 100 USD', () => {
    const { note } = run([listing(98_449), listing(104_050)])
    expect(note).toMatchObject({ lowUsd: 98_400, highUsd: 104_100 })
  })
  it.each([
    [98_449, 98_400],
    [98_450, 98_500],
    [98_451, 98_500],
    [49, 0],
    [100_000, 100_000],
  ])('roundToHundred(%s) is %s', (value, rounded) => {
    expect(roundToHundred(value)).toBe(rounded)
  })
  it('writes the note for today, as a calendar day, at reference scope', () => {
    const { note } = run([listing(100_000), listing(101_000)])
    expect(note).toMatchObject({ date: TODAY, scope: 'reference' })
  })
  it('never carries a selling price', () => {
    const { note } = run([listing(100_000), listing(101_000)])
    expect(Object.keys(note ?? {}).sort()).toEqual(
      ['basis', 'dataPoints', 'date', 'highUsd', 'lowUsd', 'position', 'scope', 'sources'].sort(),
    )
  })
})

describe('rule 3: position against retail', () => {
  it.each([
    [110_000, 'around'],
    [110_001, 'above'],
    [90_000, 'around'],
    [89_999, 'below'],
    [100_000, 'around'],
  ] as const)('median %s against retail 100,000 is %s', (median, position) => {
    expect(positionAgainstRetail(median, 100_000)).toBe(position)
  })
  it('uses the median of the listings used, not the rounded ends', () => {
    // Median 110,040: above, although the range rounds to 110,000.
    const { note } = run([listing(110_040), listing(110_040), listing(110_040)])
    expect(note).toMatchObject({ lowUsd: 110_000, highUsd: 110_000, position: 'above' })
  })
  it.each([
    [[100_000, 101_000, 130_000], 'around'],
    [[70_000, 99_000, 100_000], 'around'],
    [[100_000, 101_000, 102_000, 103_000, 140_000, 141_000], 'around'],
  ] as const)(
    'uses the median, not the mean or the midpoint of the ends: %j is %s',
    (prices, position) => {
      const { note } = run(prices.map((p) => listing(p)))
      expect(note?.position).toBe(position)
    },
  )
  it('the median of an even count is the mean of the middle two', () => {
    expect(medianOf([100, 300, 200, 400])).toBe(250)
    expect(medianOf([5, 1, 3])).toBe(3)
  })
  it('places a listing range well over retail above', () => {
    const { note } = run([listing(150_000), listing(160_000)])
    expect(note?.position).toBe('above')
  })
  it('places a listing range well under retail below', () => {
    const { note } = run([listing(70_000), listing(80_000)])
    expect(note?.position).toBe('below')
  })
})

describe('rule 4: one listing, or no retail', () => {
  it('one listing shows retail only, dated the day the retail was checked: no range, no position', () => {
    const { note, log } = run([listing(140_000)])
    expect(note).toEqual({
      lowUsd: 100_000,
      highUsd: 100_000,
      date: '2026-11-01',
      basis: 'brand_list_price',
      sources: ['https://brand.example.com/5711'],
      dataPoints: 1,
      scope: 'reference',
    })
    expect(log).toMatchObject({ outcome: 'retail_only', listingsMatched: 1, listingsUsed: 0 })
  })
  it('a retail checked on the lookup day itself is fine', () => {
    expect(run([listing(140_000)], { retailCheckedOn: TODAY }).note?.date).toBe(TODAY)
  })
  it.each([undefined, null, '', '2026-02-30', '2026-12-17', '2026-11-01T10:00:00Z'])(
    'one listing with a retail date that is missing, not real or after today (%j) writes nothing',
    (retailCheckedOn) => {
      const { note, log } = run([listing(140_000)], { retailCheckedOn })
      expect(note).toBeNull()
      expect(log).toMatchObject({ outcome: 'retail_without_date', listingsUsed: 0 })
    },
  )
  it('one listing with retail but no web link for the retail writes nothing', () => {
    const { note, log } = run([listing(140_000)], { retailSourceUrl: null })
    expect(note).toBeNull()
    expect(log.outcome).toBe('retail_without_source')
  })
  it('one listing and no retail writes nothing', () => {
    const { note, log } = run([listing(140_000)], { retailUsd: null })
    expect(note).toBeNull()
    expect(log.outcome).toBe('single_listing_no_retail')
  })
  it('no retail shows the range only, with no position', () => {
    const { note } = run([listing(140_000), listing(150_000)], { retailUsd: null })
    expect(note).toMatchObject({ lowUsd: 140_000, highUsd: 150_000, basis: 'dealer_listings' })
    expect(note).not.toHaveProperty('position')
  })
  it('with no retail, a shown retail cannot be compared, so the listing is kept', () => {
    const { note } = run([listing(140_000, { shownRetailUsd: 120_000 }), listing(150_000)], {
      retailUsd: null,
    })
    expect(note?.dataPoints).toBe(2)
  })
})

describe('rule 5: listings that disagree wildly write nothing', () => {
  it('the PRD example, 412,000 to 2.1 million USD, writes nothing', () => {
    const { note, log } = run([listing(412_000), listing(2_100_000)], { retailUsd: 450_000 })
    expect(note).toBeNull()
    expect(log).toMatchObject({
      outcome: 'mixed_variants',
      listingsMatched: 2,
      listingsUsed: 0,
      nextLookupOn: null,
    })
  })
  it('the threshold is a high-to-low ratio above 3', () => {
    expect(MIXED_VARIANT_RATIO).toBe(3)
    expect(run([listing(100_000), listing(300_000)]).note).not.toBeNull()
    expect(run([listing(100_000), listing(300_001)]).note).toBeNull()
  })
  it('is judged on the listings the range uses: one stray outlier among five is trimmed first', () => {
    const { note } = run([100_000, 101_000, 102_000, 103_000, 2_100_000].map((p) => listing(p)))
    expect(note).toMatchObject({ lowUsd: 101_000, highUsd: 103_000 })
  })
  it('two variants among five still write nothing', () => {
    const { note, log } = run(
      [412_000, 415_000, 420_000, 2_000_000, 2_100_000].map((p) => listing(p)),
    )
    expect(note).toBeNull()
    expect(log.outcome).toBe('mixed_variants')
  })
})

describe('rule 6: model-code brands get one model-level note', () => {
  const journe = {
    brandHandle: 'f-p-journe',
    reference: null,
    modelKey: 'chronometre-bleu',
    retailUsd: 60_000,
  }
  it('F.P. Journe is a model-code brand, by handle', () => {
    expect(isModelCodeBrand('f-p-journe')).toBe(true)
    expect(isModelCodeBrand(' F-P-Journe ')).toBe(true)
    expect(isModelCodeBrand('armin-strom')).toBe(false)
  })
  it('matches on the model only, keeps every version, and labels the note model scope', () => {
    const items = [
      listing(150_000, {
        reference: 'CB 39 TA',
        modelKey: 'chronometre-bleu',
        shownRetailUsd: 52_000,
      }),
      listing(160_000, { reference: 'CB 39 RG', modelKey: 'chronometre-bleu' }),
      listing(170_000, { reference: null, modelKey: 'chronometre-bleu' }),
      listing(300_000, { reference: 'RS', modelKey: 'resonance' }),
    ]
    const { note, log } = run(items, journe)
    expect(note).toMatchObject({ lowUsd: 150_000, highUsd: 170_000, scope: 'model', dataPoints: 3 })
    expect(log.dropped).toEqual([{ url: items[3].url, reason: 'model_mismatch' }])
    expect(MODEL_SCOPE_LABEL).toBe('for this model in all versions')
  })
  it('a model-level note has no position: one version retail is not the retail of all versions', () => {
    const { note } = run(
      [
        listing(150_000, { modelKey: 'chronometre-bleu' }),
        listing(160_000, { modelKey: 'chronometre-bleu' }),
      ],
      journe,
    )
    expect(note).not.toHaveProperty('position')
  })
  it('a model-level lookup with one listing writes nothing (no retail for all versions)', () => {
    const { note, log } = run([listing(150_000, { modelKey: 'chronometre-bleu' })], journe)
    expect(note).toBeNull()
    expect(log.outcome).toBe('single_listing_no_retail')
  })
  it('a model-code watch needs its model key; a listing without one is dropped', () => {
    expect(
      run([listing(150_000), listing(160_000)], { ...journe, modelKey: null }).log.outcome,
    ).toBe('no_reference')
    const noModel = listing(155_000, { modelKey: null })
    const { note, log } = run(
      [
        listing(150_000, { modelKey: 'chronometre-bleu' }),
        listing(160_000, { modelKey: 'chronometre-bleu' }),
        noModel,
      ],
      journe,
    )
    expect(note?.dataPoints).toBe(2)
    expect(log.dropped).toEqual([{ url: noModel.url, reason: 'model_mismatch' }])
  })
  it('another brand needs the reference: a watch with none writes nothing', () => {
    const { note, log } = run([listing(100_000), listing(101_000)], { reference: null })
    expect(note).toBeNull()
    expect(log.outcome).toBe('no_reference')
  })
})

describe('rule 7: every lookup is logged', () => {
  it('no listings at all is logged as no data, not retried for 30 days', () => {
    const { note, log } = run([])
    expect(note).toBeNull()
    expect(NO_DATA_RETRY_DAYS).toBe(30)
    expect(log).toMatchObject({
      date: TODAY,
      outcome: 'no_data',
      listingsFound: 0,
      listingsMatched: 0,
      listingsUsed: 0,
      nextLookupOn: '2027-01-15',
    })
  })
  it('only unusable listings is no data too', () => {
    const { note, log } = run([listing(100_000, { reference: 'OTHER' })])
    expect(note).toBeNull()
    expect(log).toMatchObject({
      outcome: 'no_data',
      listingsFound: 1,
      listingsUsed: 0,
      nextLookupOn: '2027-01-15',
    })
  })
  it('the 30 days cross a month end and a leap day', () => {
    expect(run([], {}, '2028-02-15').log.nextLookupOn).toBe('2028-03-16')
  })
  it('a written note is logged with what was used and when to look again', () => {
    const items = [listing(100_000), listing(101_000), listing(100_000, { reference: 'X' })]
    const { log } = run(items)
    expect(log).toEqual({
      date: TODAY,
      brandHandle: 'armin-strom',
      reference: '5711/1A-010',
      modelKey: 'nautilus',
      scope: 'reference',
      outcome: 'range',
      listingsFound: 3,
      listingsMatched: 2,
      listingsUsed: 2,
      dropped: [{ url: items[2].url, reason: 'reference_mismatch' }],
      nextLookupOn: null,
    })
  })
  it('the two listings trimmed by rule 2 are logged as dropped; listingsUsed counts what the note rests on', () => {
    const items = [130_000, 90_000, 100_000, 95_000, 105_000, 101_000].map((p) => listing(p))
    const bad = listing(100_000, { reference: 'X' })
    const { note, log } = run([...items, bad])
    expect(note?.dataPoints).toBe(4)
    expect(log).toMatchObject({ listingsFound: 7, listingsMatched: 6, listingsUsed: 4 })
    expect(log.dropped).toEqual([
      { url: bad.url, reason: 'reference_mismatch' },
      { url: items[1].url, reason: 'trimmed_extreme' },
      { url: items[0].url, reason: 'trimmed_extreme' },
    ])
  })
  it('a write-nothing outcome uses no listings', () => {
    const { log } = run([412_000, 415_000, 420_000, 2_000_000, 2_100_000].map((p) => listing(p)))
    expect(log).toMatchObject({ outcome: 'mixed_variants', listingsMatched: 5, listingsUsed: 0 })
    expect(log.dropped.map((d) => d.reason)).toEqual(['trimmed_extreme', 'trimmed_extreme'])
    expect(run([listing(140_000)], { retailUsd: null }).log).toMatchObject({
      outcome: 'single_listing_no_retail',
      listingsMatched: 1,
      listingsUsed: 0,
    })
  })
  it('refuses a today that is not a calendar day', () => {
    expect(() => run([], {}, '2026-12-16T10:00:00Z')).toThrow()
    expect(() => run([], {}, '2026-02-30')).toThrow()
  })
  it('does not change its input', () => {
    const items = [
      listing(130_000),
      listing(90_000),
      listing(100_000),
      listing(95_000),
      listing(105_000),
    ]
    const copy = structuredClone(items)
    run(items)
    expect(items).toEqual(copy)
  })
})
