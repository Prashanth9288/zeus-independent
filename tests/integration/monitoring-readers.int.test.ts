import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Lead, Watch } from '@/payload-types'
import { countEnquiryClicks, listShownPhotos } from '@/server/monitoring/readers'

// B-3.4 (guide finding 36): the two readers of the daily run, on the test database. The unit tests prove the logic against
// a stand-in; this file proves that Payload really accepts the questions they ask (the filters, the page-by-page read)
// and that the answer is the public view: only photos the pages may show, and only clicks of the enquiry kind.
// The tests look only at their own records (handles starting "b34-", the window of 15 November 2026), so they do not
// depend on what else is in the test database. Made-up test values only.
const payload = await getPayload({ config })
const ids = {} as Record<string, number>

const cdn = (name: string) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/files/b34-${name}`

const brand = async (handle: string, status: 'active' | 'draft') =>
  (ids[handle] = (await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status } as Brand })).id)
const watch = async (handle: string, brandHandle: string, status: 'active' | 'draft') =>
  (ids[handle] = (
    await payload.create({
      collection: 'watches',
      data: { handle, brand: ids[brandHandle], title: `Title ${handle}`, sourceUrl: 'https://example.com/w', status } as Watch,
    })
  ).id)
// Photos go straight into the table: a new photo link would otherwise be checked against Shopify over the network.
const photo = (watchHandle: string, brandHandle: string, name: string, permission: string, credit: string | null) =>
  payload.db.create({
    collection: 'images',
    data: {
      watch: ids[watchHandle],
      brand: ids[brandHandle],
      url: cdn(name),
      permission,
      position: 0,
      credit,
      sourceUrl: 'https://example.com/photo',
      alt: 'A photo',
      fillFrame: false,
    },
  })
const click = (data: Partial<Lead> & { code: string }) =>
  payload.create({ collection: 'leads', data: { type: 'enquiry', ...data } as Lead })

const ours = (photos: { url: string; watch: string }[]) => photos.filter((p) => p.watch.startsWith('b34-'))

beforeAll(async () => {
  await brand('b34-active', 'active')
  await brand('b34-quiet', 'draft')
  await watch('b34-live', 'b34-active', 'active')
  await watch('b34-draft-watch', 'b34-active', 'draft')
  await watch('b34-under-quiet', 'b34-quiet', 'active')

  // Shown: a live watch of an active brand, permission public_credited or cleared, with a credit line (rule R9).
  await photo('b34-live', 'b34-active', 'live-front.jpg', 'public_credited', 'B34 press')
  await photo('b34-live', 'b34-active', 'live-side.jpg', 'cleared', 'B34 lens')
  // Not shown, each for one reason.
  await photo('b34-live', 'b34-active', 'live-not-cleared.jpg', 'not_cleared', 'B34 press')
  await photo('b34-live', 'b34-active', 'live-removed.jpg', 'removed_on_request', 'B34 press')
  await photo('b34-live', 'b34-active', 'live-no-credit.jpg', 'public_credited', null)
  await photo('b34-draft-watch', 'b34-active', 'draft-watch.jpg', 'public_credited', 'B34 press')
  await photo('b34-under-quiet', 'b34-quiet', 'quiet-brand.jpg', 'public_credited', 'B34 press')

  // Clicks of 15 November 2026 (UTC): the window is from its first millisecond up to, not including, 16 November.
  await click({ code: 'ZI-b34-start', createdAt: '2026-11-15T00:00:00.000Z' })
  await click({ code: 'ZI-b34-middle', createdAt: '2026-11-15T10:00:00.000Z' })
  await click({ code: 'ZI-b34-last', createdAt: '2026-11-15T23:59:59.999Z' })
  await click({ code: 'ZI-b34-end', createdAt: '2026-11-16T00:00:00.000Z' })
  await click({ code: 'ZI-b34-before', createdAt: '2026-11-14T23:59:59.999Z' })
  await click({ code: 'ZI-SELL-b34', type: 'sell', createdAt: '2026-11-15T12:00:00.000Z' })
})

describe('listShownPhotos on the real tables', () => {
  it('lists exactly the photos the pages may show, with the handle of their watch', async () => {
    const shown = ours(await listShownPhotos(payload))
    expect(shown.map((p) => [p.watch, p.url]).sort()).toEqual([
      ['b34-live', cdn('live-front.jpg')],
      ['b34-live', cdn('live-side.jpg')],
    ])
  })

  it('gives the same answer when it reads two rows at a time (page by page)', async () => {
    const all = await listShownPhotos(payload)
    expect(await listShownPhotos(payload, 2)).toEqual(all)
    expect(ours(all)).toHaveLength(2)
  })
})

describe('countEnquiryClicks on the real table', () => {
  it('counts the enquiry clicks from the start of the window up to, not including, its end', async () => {
    expect(await countEnquiryClicks(payload, '2026-11-15T00:00:00.000Z', '2026-11-16T00:00:00.000Z')).toBe(3)
  })

  it('counts no sell click, and nothing in a window without clicks', async () => {
    expect(await countEnquiryClicks(payload, '2026-11-15T11:00:00.000Z', '2026-11-15T13:00:00.000Z')).toBe(0)
    expect(await countEnquiryClicks(payload, '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z')).toBe(0)
  })
})
