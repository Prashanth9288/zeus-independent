import { describe, expect, it } from 'vitest'

import { getBrandPage, getWatchPage } from '@/server/queries'
import { tagsForChange } from '@/server/queries/cache-tags'
import { SAMPLE_MARKET_NOTES } from '@/server/queries/sample-data'

// For A-2.4 (PRD PUB-5: a card shows the size, the market chip and the estimate line). Contract C7: optional fields
// only. In the unit project @/server/queries is the sample stand-in, so Person A's card tests get the same fields.
describe('a watch card carries the size and the latest market note (for A-2.4)', () => {
  it('every card has caseDiameterMm and caseDiameterText, as the watch page has them', async () => {
    const page = await getBrandPage('sample-atelier')
    expect(page?.items.length).toBeGreaterThan(0)
    for (const card of page!.items) {
      expect(card).toHaveProperty('caseDiameterMm')
      expect(card).toHaveProperty('caseDiameterText')
    }
    const first = page!.items.find((c) => c.handle === 'sample-atelier-001')
    expect(first).toMatchObject({ caseDiameterMm: 39, caseDiameterText: null })
  })

  it('a card with a market note carries it whole (the estimate is lowUsd to highUsd, the chip is position and basis)', async () => {
    const page = await getBrandPage('sample-atelier')
    const first = page!.items.find((c) => c.handle === 'sample-atelier-001')
    expect(first?.marketNote).toEqual(SAMPLE_MARKET_NOTES['sample-atelier-001'])
  })

  it('a card with no market note says so with null', async () => {
    const page = await getBrandPage('sample-atelier')
    const others = page!.items.filter((c) => !SAMPLE_MARKET_NOTES[c.handle])
    expect(others.length).toBeGreaterThan(0)
    for (const card of others) expect(card.marketNote).toBeNull()
  })

  it('a card gets a copy: changing it does not change the sample data', async () => {
    const page = await getBrandPage('sample-atelier')
    const first = page!.items.find((c) => c.handle === 'sample-atelier-001')!
    first.marketNote!.sources.push('https://example.com/changed')
    first.marketNote!.lowUsd = 1
    expect(SAMPLE_MARKET_NOTES['sample-atelier-001'].sources).toEqual(['https://example.com/market/sample-atelier-001'])
    expect(SAMPLE_MARKET_NOTES['sample-atelier-001'].lowUsd).toBe(31600)
  })

  it('the watch page keeps its own market note as before', async () => {
    const page = await getWatchPage('sample-atelier', 'sample-atelier-001')
    expect(page?.marketNote).toEqual(SAMPLE_MARKET_NOTES['sample-atelier-001'])
    expect(page?.watch).not.toHaveProperty('marketNote')
  })
})

describe('a new market note refreshes the brand page too, now that its cards show it', () => {
  it('a market note purges its watch page and its brand page', () => {
    expect(tagsForChange({ table: 'market-notes', watches: [{ brandHandle: 'a', handle: 'w' }] }).sort()).toEqual(
      ['zi:brand:a', 'zi:watch:a/w'].sort(),
    )
  })

  it('a yearly price still purges only its watch page: no card shows it', () => {
    expect(tagsForChange({ table: 'value-history', watches: [{ brandHandle: 'a', handle: 'w' }] })).toEqual(['zi:watch:a/w'])
  })
})
