import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand, Watch } from '@/payload-types'

// For A-2.4 (PRD PUB-5, contract C7): the real brand page data on the test database. A card carries the watch's size
// and its latest market note. next/cache is replaced so the functions call straight through. Made-up test values.
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args),
  revalidateTag: () => {},
}))

const { getBrandPage, getWatchPage } = await import('@/server/queries')

const payload = await getPayload({ config })
const ids = {} as Record<string, number>
const source = 'https://example.com/card'

const watch = async (handle: string, extra: Partial<Watch> = {}) =>
  (ids[handle] = (
    await payload.create({
      collection: 'watches',
      data: { handle, brand: ids['card-atelier'], title: `Title ${handle}`, sourceUrl: source, status: 'active', ...extra } as Watch,
    })
  ).id)
const note = (watchHandle: string, date: string, low: number, extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'market-notes',
    data: { watch: ids[watchHandle], lowUsd: low, highUsd: low + 2000, date, basis: 'auction_results', sources: ['https://example.com/n'], position: 'below', scope: 'reference', ...extra },
  })

beforeAll(async () => {
  ids['card-atelier'] = (await payload.create({ collection: 'brands', data: { handle: 'card-atelier', name: 'Card Atelier', status: 'active' } as Brand })).id
  await watch('card-a', { reference: 'CA-1', modelKey: 'card-model', caseDiameterMm: 40.5, caseDiameterText: '40.5 mm' })
  await watch('card-b', { reference: 'CA-2', modelKey: 'card-model' })
  await watch('card-c', { reference: 'CA-3' })
  // Written newest first and on purpose out of order: the latest is chosen by its date, not by when it was written.
  await note('card-a', '2026-12-01', 12000)
  await note('card-a', '2026-10-01', 9000)
  // Two notes of card-c on the same day: the one written last wins. card-c's notes are newer than card-a's.
  await note('card-c', '2026-12-20', 30000)
  await note('card-c', '2026-12-20', 31000)
})

describe('brand page cards carry size and the latest market note (for A-2.4)', () => {
  it('a card has the stored case size', async () => {
    const page = await getBrandPage('card-atelier')
    const a = page?.items.find((c) => c.handle === 'card-a')
    expect(a).toMatchObject({ caseDiameterMm: 40.5, caseDiameterText: '40.5 mm' })
    expect(page?.items.find((c) => c.handle === 'card-b')).toMatchObject({ caseDiameterMm: null, caseDiameterText: null })
  })

  it('a card has the latest market note by its date, shaped as on the watch page', async () => {
    const page = await getBrandPage('card-atelier')
    const a = page?.items.find((c) => c.handle === 'card-a')
    expect(a?.marketNote).toEqual({
      lowUsd: 12000,
      highUsd: 14000,
      date: '2026-12-01',
      basis: 'auction_results',
      sources: ['https://example.com/n'],
      position: 'below',
      scope: 'reference',
    })
    expect(a?.marketNote).toEqual((await getWatchPage('card-atelier', 'card-a'))?.marketNote)
  })

  it('each card gets its own latest note; of two on the same day, the one written last', async () => {
    const page = await getBrandPage('card-atelier')
    expect(page?.items.find((c) => c.handle === 'card-c')?.marketNote).toMatchObject({ lowUsd: 31000, date: '2026-12-20' })
    expect(page?.items.find((c) => c.handle === 'card-a')?.marketNote).toMatchObject({ lowUsd: 12000, date: '2026-12-01' })
  })

  it('reads one note per card, never the whole history of the watches on the page', async () => {
    const find = vi.spyOn(payload, 'find')
    try {
      await getBrandPage('card-atelier')
      const noteReads = find.mock.calls.map(([args]) => args).filter((args) => args.collection === 'market-notes')
      expect(noteReads.length).toBeGreaterThan(0)
      for (const args of noteReads) expect(args.limit).toBe(1)
    } finally {
      find.mockRestore()
    }
  })

  it('the watch itself keeps no marketNote: the watch page has it once, on the page', async () => {
    const page = await getWatchPage('card-atelier', 'card-a')
    expect(page?.watch).not.toHaveProperty('marketNote')
    expect(page?.marketNote).toMatchObject({ lowUsd: 12000 })
  })

  it('a card with no market note has null', async () => {
    const page = await getBrandPage('card-atelier')
    expect(page?.items.find((c) => c.handle === 'card-b')?.marketNote).toBeNull()
  })

  it('the other-version cards on a watch page carry them too', async () => {
    const page = await getWatchPage('card-atelier', 'card-b')
    expect(page?.otherVersions.map((c) => c.handle)).toEqual(['card-a'])
    expect(page?.otherVersions[0]).toMatchObject({ caseDiameterMm: 40.5, marketNote: { lowUsd: 12000, date: '2026-12-01' } })
  })
})
