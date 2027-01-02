// B-3.4 (guide finding 36): the two readers the daily run needs. listShownPhotos() gives the checker every photo
// address the pages may show (all of them, page by page: Payload's default is ten rows), with its watch; countEnquiryClicks()
// counts the enquiry clicks stored in a window. Both read with overrideAccess (a job, not a person) from stand-in tables.
import { describe, expect, it } from 'vitest'

import { countEnquiryClicks, listShownPhotos, PHOTO_PAGE_SIZE } from '@/server/monitoring/readers'

type Doc = Record<string, unknown>
type Where = Record<string, unknown>
type FindArgs = { collection: string; where?: Where; limit?: number; page?: number; pagination?: boolean; [key: string]: unknown }

/** Does one document match the few condition shapes the readers use (and, equals, in)? */
function matches(doc: Doc, where: Where | undefined): boolean {
  if (where === undefined) return true
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'and') return (condition as Where[]).every((part) => matches(doc, part))
    const test = condition as { equals?: unknown; in?: unknown[] }
    if ('equals' in test) return doc[key] === test.equals
    if ('in' in test) return (test.in ?? []).map(String).includes(String(doc[key]))
    throw new Error(`the stand-in does not know the condition on ${key}`)
  })
}

/** A stand-in for the Payload calls of the readers, answering from small tables, and remembering every call. */
function fakePayload(tables: Record<string, Doc[]>) {
  const calls: FindArgs[] = []
  const counts: Record<string, unknown>[] = []
  return {
    calls,
    counts,
    find: async (args: FindArgs) => {
      calls.push(args)
      const rows = (tables[args.collection] ?? []).filter((doc) => matches(doc, args.where))
      if (args.pagination === false) return { docs: rows, hasNextPage: false, totalDocs: rows.length, page: 1 }
      const limit = args.limit ?? 10
      const page = args.page ?? 1
      return {
        docs: rows.slice((page - 1) * limit, page * limit),
        hasNextPage: page * limit < rows.length,
        totalDocs: rows.length,
        page,
      }
    },
    count: async (args: Record<string, unknown>) => {
      counts.push(args)
      return { totalDocs: 7 }
    },
  }
}

const CDN = 'https://cdn.shopify.com/s/files/1/0001/2345/6789'
const photo = (id: number, over: Doc = {}): Doc => ({
  id,
  url: `${CDN}/p${id}.jpg`,
  watch: 1,
  permission: 'public_credited',
  credit: 'Photo: Sample Atelier',
  sourceUrl: 'https://example.test/source',
  ...over,
})
const tables = (images: Doc[], over: { watches?: Doc[]; brands?: Doc[] } = {}) => ({
  images,
  watches: over.watches ?? [{ id: 1, handle: 'sample-watch', status: 'active', brand: 10 }],
  brands: over.brands ?? [{ id: 10, status: 'active' }],
})

describe('listShownPhotos', () => {
  it('gives the address of a shown photo with the handle of its watch', async () => {
    const db = fakePayload(tables([photo(1)]))
    expect(await listShownPhotos(db as never)).toEqual([{ url: `${CDN}/p1.jpg`, watch: 'sample-watch' }])
  })

  it('reads every page, not the first ten rows a plain find gives', async () => {
    const images = Array.from({ length: 1205 }, (_, i) => photo(i + 1))
    const db = fakePayload(tables(images))
    const shown = await listShownPhotos(db as never, 500)
    expect(shown).toHaveLength(1205)
    const imageReads = db.calls.filter((c) => c.collection === 'images')
    expect(imageReads.map((c) => [c.page, c.limit])).toEqual([[1, 500], [2, 500], [3, 500]])
  })

  it('reads a page of 500 rows unless told otherwise', async () => {
    const db = fakePayload(tables([photo(1)]))
    await listShownPhotos(db as never)
    expect(PHOTO_PAGE_SIZE).toBe(500)
    expect(db.calls.find((c) => c.collection === 'images')?.limit).toBe(500)
  })

  it('reads as a job: overrideAccess on, no populated relations, only the fields it needs', async () => {
    const db = fakePayload(tables([photo(1)]))
    await listShownPhotos(db as never)
    for (const call of db.calls) {
      expect(call.overrideAccess).toBe(true)
      expect(call.depth).toBe(0)
    }
    const read = db.calls.find((c) => c.collection === 'images')
    expect(read?.select).toEqual({ url: true, watch: true, permission: true, credit: true, sourceUrl: true })
  })

  it('asks only for photos with a showing permission (public_credited or cleared)', async () => {
    const db = fakePayload(tables([photo(1)]))
    await listShownPhotos(db as never)
    expect(db.calls.find((c) => c.collection === 'images')?.where).toEqual({ permission: { in: ['public_credited', 'cleared'] } })
  })

  it.each([
    ['not cleared', { permission: 'not_cleared' }],
    ['removed on request', { permission: 'removed_on_request' }],
    ['no credit line', { credit: null }],
    ['a blank credit line', { credit: '   ' }],
    ['a credit of zero-width characters only', { credit: '\u200b\u200b' }],
    ['no source link', { sourceUrl: null }],
    ['a source that is not a web link', { sourceUrl: 'javascript:alert(1)' }],
  ])('leaves out a photo with %s (rule R9: the pages would not show it)', async (_name, over) => {
    const db = fakePayload(tables([photo(1, over), photo(2)]))
    expect((await listShownPhotos(db as never)).map((p) => p.url)).toEqual([`${CDN}/p2.jpg`])
  })

  it('leaves out a photo of a draft or archived watch, and of a watch that is gone', async () => {
    const watches = [
      { id: 1, handle: 'live', status: 'active', brand: 10 },
      { id: 2, handle: 'draft', status: 'draft', brand: 10 },
      { id: 3, handle: 'old', status: 'archived', brand: 10 },
    ]
    const db = fakePayload(tables([photo(1, { watch: 1 }), photo(2, { watch: 2 }), photo(3, { watch: 3 }), photo(4, { watch: 99 })], { watches }))
    expect(await listShownPhotos(db as never)).toEqual([{ url: `${CDN}/p1.jpg`, watch: 'live' }])
  })

  it('leaves out a photo whose brand is not active', async () => {
    const watches = [
      { id: 1, handle: 'live', status: 'active', brand: 10 },
      { id: 2, handle: 'hidden-brand', status: 'active', brand: 11 },
    ]
    const brands = [
      { id: 10, status: 'active' },
      { id: 11, status: 'draft' },
    ]
    const db = fakePayload(tables([photo(1, { watch: 1 }), photo(2, { watch: 2 })], { watches, brands }))
    expect((await listShownPhotos(db as never)).map((p) => p.watch)).toEqual(['live'])
  })

  it('reads a watch as a number, a text or a filled-in record', async () => {
    const db = fakePayload(tables([photo(1, { watch: '1' }), photo(2, { watch: { id: 1 } })]))
    expect((await listShownPhotos(db as never)).map((p) => p.watch)).toEqual(['sample-watch', 'sample-watch'])
  })

  it('asks for the watches of a page once, and only for those of the photos that stay', async () => {
    const db = fakePayload(tables([photo(1), photo(2), photo(3, { credit: null, watch: 5 })]))
    await listShownPhotos(db as never)
    const watchReads = db.calls.filter((c) => c.collection === 'watches')
    expect(watchReads).toHaveLength(1)
    expect(JSON.stringify(watchReads[0].where)).toContain('"in":[1]')
    expect(JSON.stringify(watchReads[0].where)).not.toContain('5')
  })

  it('gives nothing, and does not read watches, when there is no photo', async () => {
    const db = fakePayload(tables([]))
    expect(await listShownPhotos(db as never)).toEqual([])
    expect(db.calls.filter((c) => c.collection === 'watches')).toHaveLength(0)
  })

  it('stops when a page comes back empty, even if it claims there is more', async () => {
    let calls = 0
    const db = {
      find: async (args: FindArgs) => {
        if (args.collection === 'brands') return { docs: [], hasNextPage: false }
        calls += 1
        // A reader that keeps asking would never end; fail at once instead of hanging the test run.
        if (calls > 3) throw new Error('the reader asked for the same empty page again and again')
        return { docs: [], hasNextPage: true }
      },
    }
    expect(await listShownPhotos(db as never)).toEqual([])
    expect(calls).toBe(1)
  })
})

describe('countEnquiryClicks', () => {
  it('counts the stored enquiry clicks from the first moment (included) to the second (excluded)', async () => {
    const db = fakePayload({})
    expect(await countEnquiryClicks(db as never, '2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z')).toBe(7)
    expect(db.counts).toEqual([
      {
        collection: 'leads',
        where: {
          and: [
            { type: { equals: 'enquiry' } },
            { createdAt: { greater_than_equal: '2026-12-22T00:00:00.000Z' } },
            { createdAt: { less_than: '2026-12-23T00:00:00.000Z' } },
          ],
        },
        overrideAccess: true,
      },
    ])
  })

  it('never counts a sell click or a quote request as an enquiry click', async () => {
    const db = fakePayload({})
    await countEnquiryClicks(db as never, 'a', 'b')
    expect(JSON.stringify(db.counts[0].where)).not.toMatch(/sell|quote/)
  })
})
