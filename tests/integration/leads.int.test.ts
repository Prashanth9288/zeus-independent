import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import { createRateLimiter } from '@/server/leads/rate-limit'
import { recordClick } from '@/server/leads/record-click'

// B-2.2 (LEAD-1): the public endpoint POST /api/enquiry-click stores one leads row per click with exactly the click
// fields, the country from the server's request headers and the time; it refuses any other field, a body that is not
// a small JSON object, a watch it does not know, and a flood from one visitor. Test values only. The records are live
// (active): since B-1.16 the route knows only live watches and brands (click-live-only.int.test.ts).
const payload = await getPayload({ config })

let watchId: number
let brandId: number
beforeAll(async () => {
  brandId = (
    await payload.create({
      collection: 'brands',
      data: { handle: 'halios', name: 'Halios', status: 'active' } as Brand,
    })
  ).id
  watchId = (
    await payload.create({
      collection: 'watches',
      data: {
        handle: 'halios-1',
        brand: brandId,
        title: 'Seaforth',
        status: 'active',
        sourceUrl: 'https://example.com/halios-1',
      } as Watch,
    })
  ).id
  await payload.create({
    collection: 'brands',
    data: { handle: 'other-brand', name: 'Other', status: 'active' } as Brand,
  })
})

const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/enquiry-click', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const count = async () => (await payload.count({ collection: 'leads' })).totalDocs

it('LEAD-1: an enquiry click stores one row with exactly the click fields, the country and the time', async () => {
  const before = await count()
  const response = await recordClick(
    request(
      {
        type: 'enquiry',
        watch: 'halios-1',
        brand: 'halios',
        page: '/watches/halios-1',
        currency: 'EUR',
        utmSource: 'instagram',
      },
      { 'x-vercel-ip-country': 'DE' },
    ),
    { payload, limiter: roomy() },
  )
  expect(response.status).toBe(204)
  expect(await count()).toBe(before + 1)
  const { docs } = await payload.find({
    collection: 'leads',
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  })
  expect(docs[0]).toMatchObject({
    type: 'enquiry',
    code: 'ZI-halios-1',
    watch: watchId,
    brand: brandId,
    page: '/watches/halios-1',
    country: 'DE',
    currency: 'EUR',
    utmSource: 'instagram',
  })
  expect(docs[0].name ?? null).toBeNull()
  expect(docs[0].contact ?? null).toBeNull()
  expect(Date.now() - new Date(docs[0].createdAt).getTime()).toBeLessThan(60_000)
})
it('the brand is taken from the watch; a brand that does not match the watch is refused', async () => {
  const response = await recordClick(request({ type: 'enquiry', watch: 'halios-1' }), {
    payload,
    limiter: roomy(),
  })
  expect(response.status).toBe(204)
  const { docs } = await payload.find({
    collection: 'leads',
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  })
  expect(docs[0].brand).toBe(brandId)
  expect(
    (
      await recordClick(request({ type: 'enquiry', watch: 'halios-1', brand: 'other-brand' }), {
        payload,
        limiter: roomy(),
      })
    ).status,
  ).toBe(400)
})
it('a sell click without a watch is stored with its brand', async () => {
  const response = await recordClick(request({ type: 'sell', brand: 'halios' }), {
    payload,
    limiter: roomy(),
  })
  expect(response.status).toBe(204)
  const { docs } = await payload.find({
    collection: 'leads',
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  })
  expect(docs[0]).toMatchObject({ type: 'sell', code: 'ZI-SELL', brand: brandId })
  expect(docs[0].watch ?? null).toBeNull()
})
it('a country header that is not two capital letters is not stored', async () => {
  await recordClick(
    request({ type: 'enquiry', watch: 'halios-1' }, { 'x-vercel-ip-country': 'xx-evil' }),
    { payload, limiter: roomy() },
  )
  const { docs } = await payload.find({
    collection: 'leads',
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  })
  expect(docs[0].country ?? null).toBeNull()
})
it.each([
  ['an extra field', { type: 'enquiry', watch: 'halios-1', name: 'A person' }],
  ['a phone number', { type: 'enquiry', watch: 'halios-1', contact: '+910000000000' }],
  ['a country sent by the browser', { type: 'enquiry', watch: 'halios-1', country: 'FR' }],
  ['a watch we do not have', { type: 'enquiry', watch: 'no-such-watch' }],
  ['a brand we do not have', { type: 'sell', brand: 'no-such-brand' }],
  ['a body that is not JSON', '{not json'],
])('refuses %s and stores nothing', async (_why, body) => {
  const before = await count()
  const response = await recordClick(request(body), { payload, limiter: roomy() })
  expect(response.status).toBe(400)
  expect(await count()).toBe(before)
})
it('refuses a body that is too large, without reading it into a row', async () => {
  const before = await count()
  const response = await recordClick(
    request({ type: 'enquiry', watch: 'halios-1', page: `/${'a'.repeat(5_000)}` }),
    { payload, limiter: roomy() },
  )
  expect(response.status).toBe(413)
  expect(await count()).toBe(before)
})
it('refuses a body sent without a length that grows past the limit, without reading it all', async () => {
  let pulled = 0
  const chunk = new TextEncoder().encode(' '.repeat(1_024))
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1
      if (pulled > 1_000) controller.close()
      else controller.enqueue(chunk)
    },
  })
  const before = await count()
  const response = await recordClick(
    new Request('http://localhost/api/enquiry-click', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body,
      duplex: 'half',
    } as RequestInit),
    { payload, limiter: roomy() },
  )
  expect(response.status).toBe(413)
  expect(pulled).toBeLessThan(10)
  expect(await count()).toBe(before)
})
it('refuses a click posted from another website, and accepts one from the storefront', async () => {
  const before = await count()
  const forged = await recordClick(
    request(
      { type: 'enquiry', watch: 'halios-1' },
      { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    ),
    {
      payload,
      limiter: roomy(),
    },
  )
  expect(forged.status).toBe(403)
  expect(await count()).toBe(before)
  const storefront = await recordClick(
    request({ type: 'enquiry', watch: 'halios-1' }, { origin: 'https://zeuskicks.com' }),
    { payload, limiter: roomy() },
  )
  expect(storefront.status).toBe(204)
})
it('a campaign link with a utm source it cannot store still stores the click', async () => {
  const before = await count()
  const response = await recordClick(
    request({ type: 'enquiry', watch: 'halios-1', utmSource: 'Instagram Story' }),
    { payload, limiter: roomy() },
  )
  expect(response.status).toBe(204)
  expect(await count()).toBe(before + 1)
  const { docs } = await payload.find({
    collection: 'leads',
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  })
  expect(docs[0].utmSource ?? null).toBeNull()
})
it('refuses a body that is not sent as JSON or plain text', async () => {
  const response = await recordClick(
    request(
      { type: 'enquiry', watch: 'halios-1' },
      { 'content-type': 'application/x-www-form-urlencoded' },
    ),
    {
      payload,
      limiter: roomy(),
    },
  )
  expect(response.status).toBe(415)
})
it('LEAD-1: rejects a flood from one visitor, and still serves another visitor', async () => {
  const limiter = createRateLimiter({ limit: 5, windowMs: 60_000 })
  const before = await count()
  const statuses: number[] = []
  for (let i = 0; i < 8; i++)
    statuses.push(
      (await recordClick(request({ type: 'enquiry', watch: 'halios-1' }), { payload, limiter }))
        .status,
    )
  expect(statuses).toEqual([204, 204, 204, 204, 204, 429, 429, 429])
  expect(await count()).toBe(before + 5)
  const flooded = await recordClick(request({ type: 'enquiry', watch: 'halios-1' }), {
    payload,
    limiter,
  })
  expect(flooded.headers.get('retry-after')).toMatch(/^\d+$/)
  const other = await recordClick(
    request({ type: 'enquiry', watch: 'halios-1' }, { 'x-forwarded-for': '198.51.100.9' }),
    { payload, limiter },
  )
  expect(other.status).toBe(204)
})
it('the route file answers POST through the same code', async () => {
  const route = await import('@/app/api/enquiry-click/route')
  expect(typeof route.POST).toBe('function')
  expect(Object.keys(route).filter((name) => /^(GET|PUT|PATCH|DELETE)$/.test(name))).toEqual([])
})
