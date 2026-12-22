import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand, Watch } from '@/payload-types'

// B-6.9 (PRD PUB-14, contract C7): getCompareWatches on the test database. At most three watches, active watches of
// active brands only, in the order chosen; a pick that is not one is skipped and the next fills its place. Next's
// cache is not running in a test, so unstable_cache calls straight through. Test values for the disposable test
// database only.
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args),
  revalidateTag: () => undefined,
}))

const { getCompareWatches } = await import('@/server/queries')

const payload = await getPayload({ config })
const source = 'https://example.com/w'
const ids = {} as Record<string, number>

const brand = async (handle: string, status: 'active' | 'draft') =>
  (ids[handle] = (await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status } as Brand })).id)
const watch = async (handle: string, brandHandle: string, status: 'active' | 'draft' | 'archived', extra: Partial<Watch> = {}) =>
  (ids[handle] = (
    await payload.create({
      collection: 'watches',
      data: { handle, brand: ids[brandHandle], title: `Title ${handle}`, sourceUrl: source, status, ...extra } as Watch,
    })
  ).id)

const pick = (handle: string, brandHandle = 'c-atelier') => ({ brandHandle, handle })

beforeAll(async () => {
  await brand('c-atelier', 'active')
  await brand('c-maison', 'active')
  await brand('c-quiet', 'draft')
  await watch('c-one', 'c-atelier', 'active', { reference: 'C-1', caseDiameterMm: 39 })
  await watch('c-two', 'c-atelier', 'active', { reference: 'C-2' })
  await watch('c-three', 'c-maison', 'active', { reference: 'C-3' })
  await watch('c-four', 'c-maison', 'active', { reference: 'C-4' })
  await watch('c-draft', 'c-atelier', 'draft')
  await watch('c-archived', 'c-atelier', 'archived')
  // An active watch of a draft brand cannot be saved (enforceWatchRules); as in queries.int.test.ts it is a draft.
  await watch('c-hidden', 'c-quiet', 'draft')
})

const handles = (pages: { watch: { handle: string } }[]) => pages.map((p) => p.watch.handle)

describe('getCompareWatches', () => {
  it('three watches can be compared, with their specs', async () => {
    const pages = await getCompareWatches([pick('c-one'), pick('c-two'), pick('c-three', 'c-maison')])
    expect(handles(pages)).toEqual(['c-one', 'c-two', 'c-three'])
    expect(pages[0].brand.handle).toBe('c-atelier')
    expect(pages[0].watch.reference).toBe('C-1')
    expect(pages[0].watch.caseDiameterMm).toBe(39)
  })

  it('a fourth is refused: never more than three come back', async () => {
    const pages = await getCompareWatches([pick('c-one'), pick('c-two'), pick('c-three', 'c-maison'), pick('c-four', 'c-maison')])
    expect(handles(pages)).toEqual(['c-one', 'c-two', 'c-three'])
  })

  it('only active watches: a draft, an archived watch and a draft watch of a draft brand are skipped', async () => {
    const pages = await getCompareWatches([
      pick('c-draft'),
      pick('c-archived'),
      pick('c-hidden', 'c-quiet'),
      pick('c-four', 'c-maison'),
      pick('c-one'),
    ])
    expect(handles(pages)).toEqual(['c-four', 'c-one'])
  })

  it('an unknown watch and a watch asked for under the wrong brand are skipped', async () => {
    const pages = await getCompareWatches([pick('no-such-watch'), pick('c-two', 'c-maison'), pick('c-three', 'c-maison')])
    expect(handles(pages)).toEqual(['c-three'])
  })

  it('reads at most five picks: a good sixth after five that load nothing is not read', async () => {
    const pages = await getCompareWatches([
      pick('c-draft'),
      pick('c-archived'),
      pick('c-hidden', 'c-quiet'),
      pick('no-such-watch'),
      pick('c-two', 'c-maison'),
      pick('c-one'),
    ])
    expect(pages).toEqual([])
  })

  it('an invalid pick and a repeated pick are ignored', async () => {
    const pages = await getCompareWatches([{ brandHandle: "c-atelier'; --", handle: 'c-one' }, pick('c-two'), pick('c-two')])
    expect(handles(pages)).toEqual(['c-two'])
  })

  it('nothing chosen, nothing returned', async () => {
    expect(await getCompareWatches([])).toEqual([])
  })
})
