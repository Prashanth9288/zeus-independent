import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import { createRateLimiter } from '@/server/leads/rate-limit'
import { recordClick } from '@/server/leads/record-click'

// B-1.16 pre-gate finding 4: the open click route must not tell a stranger whether a draft or archived watch (or
// brand) exists. Only a live (active) watch or brand is known to it; any other handle gets exactly the answer of a
// handle that does not exist, and no row is stored. The quote form already works this way (quote-lead.ts).
// Made-up records on the guarded test database only.
const payload = await getPayload({ config })

beforeAll(async () => {
  const live = (
    await payload.create({ collection: 'brands', data: { handle: 'live-atelier', name: 'Live Atelier', status: 'active' } as Brand })
  ).id
  await payload.create({ collection: 'brands', data: { handle: 'draft-atelier', name: 'Draft Atelier', status: 'draft' } as Brand })
  await payload.create({
    collection: 'brands',
    data: { handle: 'archived-atelier', name: 'Archived Atelier', status: 'archived' } as Brand,
  })
  for (const [handle, status] of [
    ['live-one', 'active'],
    ['draft-one', 'draft'],
    ['archived-one', 'archived'],
  ] as const) {
    await payload.create({
      collection: 'watches',
      data: {
        handle,
        title: `Model ${handle}`,
        status,
        reference: `REF-${handle}`,
        brand: live,
        sourceUrl: `https://example.com/${handle}`,
      } as Watch,
    })
  }
})

const request = (body: unknown) =>
  new Request('http://localhost/api/enquiry-click', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7' },
    body: JSON.stringify(body),
  })
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const count = async () => (await payload.count({ collection: 'leads', overrideAccess: true })).totalDocs
const answer = async (body: unknown) => {
  const response = await recordClick(request(body), { payload, limiter: roomy() })
  return { status: response.status, body: await response.text(), type: response.headers.get('content-type') }
}

describe('the click route knows only live watches and brands', () => {
  it('a live watch is stored as before', async () => {
    const before = await count()
    expect((await answer({ type: 'enquiry', watch: 'live-one' })).status).toBe(204)
    expect(await count()).toBe(before + 1)
  })

  it('a draft or archived watch answers exactly like a watch that does not exist, and stores nothing', async () => {
    const unknown = await answer({ type: 'enquiry', watch: 'no-such-watch' })
    expect(unknown.status).toBe(400)
    const before = await count()
    expect(await answer({ type: 'enquiry', watch: 'draft-one' })).toEqual(unknown)
    expect(await answer({ type: 'enquiry', watch: 'archived-one' })).toEqual(unknown)
    expect(await answer({ type: 'sell', watch: 'draft-one' })).toEqual(await answer({ type: 'sell', watch: 'no-such-watch' }))
    expect(await count()).toBe(before)
  })

  it('a draft or archived brand answers exactly like a brand that does not exist, and stores nothing', async () => {
    const unknown = await answer({ type: 'sell', brand: 'no-such-atelier' })
    expect(unknown.status).toBe(400)
    const before = await count()
    expect(await answer({ type: 'sell', brand: 'draft-atelier' })).toEqual(unknown)
    expect(await answer({ type: 'sell', brand: 'archived-atelier' })).toEqual(unknown)
    expect(await count()).toBe(before)
    expect((await answer({ type: 'sell', brand: 'live-atelier' })).status).toBe(204)
  })
})
