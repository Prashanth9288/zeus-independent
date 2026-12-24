import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'

// B-1.5 (plan v2 Task 9, slice 9.3; R6, R11, D6): the evidence tables refuse an estimate or a claim without a source
// link, on create and on every edit, and a date reads back as the day that was typed.
const payload = await getPayload({ config })

let watchId: number
let brandId: number
beforeAll(async () => {
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'evidence-brand', name: 'Sample Atelier' } as Brand })).id
  watchId = (
    await payload.create({ collection: 'watches', data: { handle: 'evidence-watch', brand: brandId, title: 'Sample Piece' } as Watch })
  ).id
})

const note = { lowUsd: 31600, highUsd: 44000, date: '2026-12-02', basis: 'dealer_listings' as const }
const link = 'https://example.com/a'

it.each([
  ['no source list', undefined],
  ['an empty list', []],
  ['a source written in words', ['EveryWatch dealer listings']],
])('R6: the API refuses an estimate with %s', async (_why, sources) => {
  await expect(
    payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources } as never }),
  ).rejects.toThrow(/source link/i)
})
it('R6: an estimate with a source link, an amount and a date is stored', async () => {
  const saved = await payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link] } })
  expect(saved.sources).toEqual([link])
})
it('R6: an edit cannot take the sources away', async () => {
  const saved = await payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link] } })
  await expect(payload.update({ collection: 'market-notes', id: saved.id, data: { sources: [] } })).rejects.toThrow(/source link/i)
})
it('R6: an edit that changes only the amount is checked against the whole stored note', async () => {
  const saved = await payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link] } })
  const updated = await payload.update({ collection: 'market-notes', id: saved.id, data: { highUsd: 45000 } })
  expect(updated.highUsd).toBe(45000)
  await expect(
    payload.update({ collection: 'market-notes', id: saved.id, data: { lowUsd: 50000 } }),
  ).rejects.toThrow(/low is above high/i)
})
it('R6: an estimate without any amount, or dated in the future, is refused', async () => {
  await expect(
    payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, lowUsd: null, highUsd: null, sources: [link] } }),
  ).rejects.toThrow(/amount/i)
  await expect(
    payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, date: '2999-01-01', sources: [link] } }),
  ).rejects.toThrow(/future/i)
})
it('a date reads back as the day that was typed', async () => {
  const saved = await payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link] } })
  expect(String(saved.date).slice(0, 10)).toBe('2026-12-02')
  const read = await payload.findByID({ collection: 'market-notes', id: saved.id })
  expect(String(read.date).slice(0, 10)).toBe('2026-12-02')
})
it('D6: a price history point needs a source link', async () => {
  await expect(
    payload.create({ collection: 'value-history', data: { watch: watchId, year: 2024, usd: 5, source: 'a report' } }),
  ).rejects.toThrow(/source/i)
  const ok = await payload.create({ collection: 'value-history', data: { watch: watchId, year: 2024, usd: 5, source: link } })
  expect(ok.source).toBe(link)
})
it('R11: a fact needs a source link, and starts unverified', async () => {
  await expect(
    payload.create({ collection: 'facts', data: { brand: brandId, statement: 'A claim', sourceUrl: 'a book' } }),
  ).rejects.toThrow(/source/i)
  const ok = await payload.create({ collection: 'facts', data: { brand: brandId, statement: 'A claim', sourceUrl: link } })
  expect(ok.verified).toBe(false)
})
it.each([undefined, 'a dealer list'])('D6: a price point needs a source link (%s)', async (sourceUrl) => {
  await expect(
    payload.create({
      collection: 'price-points',
      data: { watch: watchId, kind: 'dealer_listing', amountUsd: 1000, date: '2026-12-02', sourceUrl: sourceUrl as string },
    }),
  ).rejects.toThrow(/source/i)
})
it('an edit cannot swap a source link for words, on any evidence table', async () => {
  const point = await payload.create({ collection: 'value-history', data: { watch: watchId, year: 2023, usd: 7, source: link } })
  await expect(payload.update({ collection: 'value-history', id: point.id, data: { source: 'words' } })).rejects.toThrow(/source/i)
  const fact = await payload.create({ collection: 'facts', data: { watch: watchId, statement: 'B', sourceUrl: link } })
  await expect(payload.update({ collection: 'facts', id: fact.id, data: { sourceUrl: '' } })).rejects.toThrow(/source/i)
})

// Independent check, 16 Dec 2026: one good link used to carry words, script addresses or chat links beside it.
it.each([['javascript:alert(1)'], ['EveryWatch dealer listings'], ['https://wa.me/919000000000'], ['   ']])(
  'R6: every source in the list must be a web link (%s)',
  async (bad) => {
    await expect(
      payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link, bad] } }),
    ).rejects.toThrow(/source link/i)
    const saved = await payload.create({ collection: 'market-notes', data: { watch: watchId, ...note, sources: [link] } })
    await expect(
      payload.update({ collection: 'market-notes', id: saved.id, data: { sources: [link, bad] } }),
    ).rejects.toThrow(/source link/i)
  },
)
it('D6: an edit cannot swap a price point\'s source link for words', async () => {
  const point = await payload.create({
    collection: 'price-points',
    data: { watch: watchId, kind: 'auction', amountUsd: 900, date: '2026-12-01', sourceUrl: link },
  })
  await expect(payload.update({ collection: 'price-points', id: point.id, data: { sourceUrl: 'an auction house' } })).rejects.toThrow(/source/i)
  expect((await payload.findByID({ collection: 'price-points', id: point.id })).sourceUrl).toBe(link)
})
