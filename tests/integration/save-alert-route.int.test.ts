import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand } from '@/payload-types'
import { type MailMessage, payloadAlertStore, recordSaveAlert } from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.6 (PUB-15): POST /api/save-alert against the guarded test database. It is closed (404) until the owner switches
// it on (AP-40); it refuses a post without consent, any extra field and a flood, and stores nothing then; a good post
// stores one unconfirmed contact with the consent time and wording, and sends one confirmation email. Made-up
// addresses only.
const payload = await getPayload({ config })
const store = payloadAlertStore(payload)
const SECRET = 'test-secret-for-alert-links-only-0000000000'
let watchId: number
const sent: MailMessage[] = []
const send = async (m: MailMessage) => (sent.push(m), true)
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })

beforeAll(async () => {
  const brand = (await payload.create({ collection: 'brands', data: { handle: 'route-b66', name: 'Route B66', status: 'active' } as Brand })).id
  watchId = (await payload.db.create({ collection: 'watches', data: { handle: 'route-b66-watch', brand, title: 'Route Watch', status: 'active', sourceUrl: 'https://example.com/w' } })).id as number
  await payload.db.create({ collection: 'watches', data: { handle: 'route-b66-draft', brand, title: 'Route Draft', status: 'draft', sourceUrl: 'https://example.com/w' } })
  // A live watch of a brand that is not live yet: its page answers 404, so it cannot be saved either.
  const hiddenBrand = (await payload.create({ collection: 'brands', data: { handle: 'route-b66-hidden', name: 'Route Hidden', status: 'draft' } as Brand })).id
  await payload.db.create({ collection: 'watches', data: { handle: 'route-b66-hidden-watch', brand: hiddenBrand, title: 'Hidden Watch', status: 'active', sourceUrl: 'https://example.com/w' } })
})

const valid = { email: 'route-visitor@example.test', consent: true, watch: 'route-b66-watch' }
const post = (body: unknown, options: Partial<Parameters<typeof recordSaveAlert>[1]> = {}) =>
  recordSaveAlert(
    new Request('http://localhost/api/save-alert', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost', 'x-forwarded-for': '203.0.113.77' },
      body: JSON.stringify(body),
    }),
    { store, send, enabled: true, wording: 'placeholder-v0', base: 'http://localhost:3000', secret: SECRET, limiter: roomy(), floodLimiter: roomy(), attemptLimiter: roomy(), ...options },
  )
const rows = async () =>
  (await payload.find({ collection: 'alert-contacts', where: { watch: { equals: watchId } }, overrideAccess: true, depth: 0, limit: 100 })).docs as unknown as Record<string, unknown>[]

describe('POST /api/save-alert on the real tables', () => {
  it('is closed until switched on', async () => {
    expect((await post(valid, { enabled: false })).status).toBe(404)
    expect(await rows()).toHaveLength(0)
  })

  it('refuses a post without consent, with any extra field, for a draft, or for a watch of a brand not live yet; stores and sends nothing', async () => {
    expect((await post({ ...valid, consent: false })).status).toBe(400)
    expect((await post({ email: valid.email, watch: valid.watch })).status).toBe(400)
    expect((await post({ ...valid, name: 'Extra' })).status).toBe(400)
    expect((await post({ ...valid, watch: 'route-b66-draft' })).status).toBe(400)
    expect((await post({ ...valid, watch: 'route-b66-hidden-watch' })).status).toBe(400)
    expect(await rows()).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('stores one unconfirmed contact with the consent time and wording, and sends one confirmation', async () => {
    const at = Date.parse('2026-11-01T09:30:00.000Z')
    expect((await post(valid, { now: () => at })).status).toBe(201)
    const [row] = await rows()
    expect(row).toMatchObject({ email: 'route-visitor@example.test', watch: watchId, consentWording: 'placeholder-v0' })
    expect(new Date(String(row.consentAt)).toISOString()).toBe('2026-11-01T09:30:00.000Z')
    expect(row.confirmedAt ?? null).toBeNull()
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toMatch(/\/api\/save-alert\/confirm\?token=/)
  })

  it('refuses a flood from one visitor, and stores nothing past the limit', async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 600_000 })
    const statuses: number[] = []
    for (let i = 0; i < 3; i++) statuses.push((await post({ ...valid, email: `flood${i}@example.test` }, { limiter })).status)
    expect(statuses).toEqual([201, 201, 429])
    expect((await rows()).filter((r) => String(r.email).startsWith('flood'))).toHaveLength(2)
  })
})
