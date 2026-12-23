import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Lead } from '@/payload-types'
import { recordQuoteLead } from '@/server/leads/quote-lead'
import { runQuoteRetention } from '@/server/leads/quote-retention'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.12 (LEAD-4): POST /api/quote-lead against the guarded test database. A submission is stored with its consent
// time and wording; a post without consent, a flood and any extra field are refused and store nothing; the route is
// closed (404) until the owner switches it on (AP-40); the audit log never keeps the visitor's details; the retention
// job removes an old lead and never a young one or a click. Made-up test contacts only.
const payload = await getPayload({ config })

let watchId: number
let brandId: number
beforeAll(async () => {
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'quote-brand', name: 'Quote Brand', status: 'active' } as Brand })).id
  // Straight into the table, as brand-search does: a live watch (the form is only on live pages) and a draft.
  const watch = (data: Record<string, unknown>) => payload.db.create({ collection: 'watches', data: { brand: brandId, sourceUrl: 'https://example.com/w', ...data } })
  watchId = (await watch({ handle: 'quote-watch-1', title: 'Quote One', status: 'active' })).id as number
  await watch({ handle: 'quote-draft-1', title: 'Quote Draft', status: 'draft' })
})

const valid = { name: 'Test Visitor', country: 'AE', whatsapp: '+15550100123', email: 'visitor@example.test', consent: true, watch: 'quote-watch-1' }
const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/quote-lead', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.40', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const send = (body: unknown, options: Partial<Parameters<typeof recordQuoteLead>[1]> = {}, headers: Record<string, string> = {}) =>
  recordQuoteLead(request(body, headers), { payload, enabled: true, wording: 'placeholder-v0', limiter: roomy(), floodLimiter: roomy(), attemptLimiter: roomy(), ...options })
const quotes = async () =>
  (await payload.find({ collection: 'leads', where: { type: { equals: 'quote' } }, depth: 0, limit: 100, overrideAccess: true })).docs as Lead[]

describe('POST /api/quote-lead', () => {
  it('stores a submission with its consent time and wording, the watch and its code', async () => {
    const before = (await quotes()).length
    const at = Date.parse('2027-03-01T10:00:00.000Z')
    const response = await send(valid, { now: () => at })
    expect(response.status).toBe(201)
    const rows = await quotes()
    expect(rows).toHaveLength(before + 1)
    const row = rows.find((lead) => lead.email === 'visitor@example.test')!
    expect(row).toMatchObject({
      type: 'quote',
      code: 'ZI-QUOTE-quote-watch-1',
      watch: watchId,
      brand: brandId,
      name: 'Test Visitor',
      country: 'AE',
      whatsapp: '+15550100123',
      consentWording: 'placeholder-v0',
    })
    expect(new Date(row.consentAt!).toISOString()).toBe('2027-03-01T10:00:00.000Z')
  })

  it('refuses a post without the consent box and stores nothing', async () => {
    const before = (await quotes()).length
    for (const consent of [false, 'on', undefined]) {
      const response = await send({ ...valid, consent })
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'consent is required' })
    }
    expect(await quotes()).toHaveLength(before)
  })

  it('refuses any extra field and stores nothing', async () => {
    const before = (await quotes()).length
    for (const extra of [{ assignedTo: 1 }, { type: 'enquiry' }, { consentAt: '2020-01-01' }, { message: 'hello' }]) {
      const response = await send({ ...valid, ...extra })
      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatch(/^field not accepted/)
    }
    expect(await quotes()).toHaveLength(before)
  })

  it('refuses a flood from one visitor and a flood from everybody together', async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 })
    const statuses: number[] = []
    for (let i = 0; i < 4; i++) statuses.push((await send({ ...valid, email: `flood${i}@example.test` }, { limiter })).status)
    expect(statuses).toEqual([201, 201, 429, 429])

    const floodLimiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxVisitors: 1 })
    const first = await send({ ...valid, email: 'crowd0@example.test' }, { floodLimiter }, { 'x-forwarded-for': '198.51.100.1' })
    const second = await send({ ...valid, email: 'crowd1@example.test' }, { floodLimiter }, { 'x-forwarded-for': '198.51.100.2' })
    expect([first.status, second.status]).toEqual([201, 429])
  })

  it('is closed until the owner switches it on, and refuses posts from elsewhere', async () => {
    expect((await send(valid, { enabled: false })).status).toBe(404)
    expect((await send(valid, {}, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await send(valid, {}, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await send({ ...valid, watch: 'no-such-watch' })).status).toBe(400)
    expect((await send({ ...valid, watch: 'quote-draft-1' })).status).toBe(400)
    expect((await send('x'.repeat(5_000))).status).toBe(413)
  })

  it('never keeps the visitor’s details in the audit log', async () => {
    await send({ ...valid, email: 'audit-check@example.test' })
    const row = (await quotes()).find((lead) => lead.email === 'audit-check@example.test')!
    const events = await payload.find({
      collection: 'audit-events',
      where: { and: [{ entity: { equals: 'leads' } }, { entityId: { equals: String(row.id) } }] },
      overrideAccess: true,
    })
    expect(events.docs).toHaveLength(1)
    const text = JSON.stringify(events.docs[0].changes)
    for (const secret of ['Test Visitor', 'audit-check@example.test', '+15550100123']) expect(text).not.toContain(secret)
    expect(text).toContain('[personal]')
  })
})

describe('quote retention on the database', () => {
  it('removes a lead older than the period; a dry run, a young lead and a click are never touched', async () => {
    const DAY = 86_400_000
    await send({ ...valid, email: 'old@example.test' })
    await payload.create({ collection: 'leads', overrideAccess: true, data: { type: 'enquiry', code: 'ZI-quote-watch-1', watch: watchId } })
    const clicks = async () => (await payload.count({ collection: 'leads', where: { type: { equals: 'enquiry' } }, overrideAccess: true })).totalDocs
    const clicksBefore = await clicks()
    // The rows are aged by moving the job's clock forward, never by editing createdAt.
    const all = await quotes()
    const newest = Math.max(...all.map((lead) => Date.parse(lead.createdAt)))
    const later = new Date(newest + 400 * DAY)

    const dry = await runQuoteRetention({ payload, now: () => later, periodDays: 365, apply: false, action: 'anonymise', log: () => {} })
    expect(dry.due).toBe(all.length)
    expect(await quotes()).toEqual(all)

    const anonymised = await runQuoteRetention({ payload, now: () => later, periodDays: 365, apply: true, action: 'anonymise', log: () => {} })
    expect(anonymised.done).toBe(all.length)
    const after = await quotes()
    expect(after).toHaveLength(all.length)
    expect(after.every((lead) => lead.name == null && lead.email == null && lead.whatsapp == null && lead.country === 'AE')).toBe(true)

    await send({ ...valid, email: 'fresh@example.test' })
    const fresh = (await quotes()).find((lead) => lead.email === 'fresh@example.test')!
    const freshAt = Date.parse(fresh.createdAt)
    const young = await runQuoteRetention({ payload, now: () => new Date(freshAt + 10 * DAY), periodDays: 365, apply: true, action: 'delete', log: () => {} })
    expect(young).toMatchObject({ due: 0, done: 0 })
    expect((await quotes()).some((lead) => lead.email === 'fresh@example.test')).toBe(true)

    const old = await runQuoteRetention({ payload, now: () => new Date(freshAt + 400 * DAY), periodDays: 365, apply: true, action: 'delete', log: () => {} })
    expect(old).toMatchObject({ due: 1, done: 1 })
    expect((await quotes()).some((lead) => lead.email === 'fresh@example.test')).toBe(false)
    expect(await clicks()).toBe(clicksBefore)
  })
})
