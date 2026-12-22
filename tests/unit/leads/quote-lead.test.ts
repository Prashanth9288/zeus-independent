import { describe, expect, it } from 'vitest'

import { parseQuote, recordQuoteLead } from '@/server/leads/quote-lead'
import { createRateLimiter } from '@/server/leads/rate-limit'
import { guardRequest } from '@/server/security/page-guard'

// B-6.12 (LEAD-4): the quote form's route, POST /api/quote-lead, against a stand-in database. It is closed (404) until
// the owner switches it on (AP-40); it takes exactly name, country, WhatsApp, email, the consent box and the watch;
// it refuses a post without consent, any extra field, a flood from one visitor or from everybody, a post from another
// website or one that is not JSON; it stores the consent time from the server's clock and the wording version.
// Made-up test contacts only.
const valid = { name: 'Test Visitor', country: 'AE', whatsapp: '+15550100123', email: 'visitor@example.test', consent: true, watch: 'fpj-cb' }

function fakePayload() {
  const created: Record<string, unknown>[] = []
  let opened = 0
  const db = {
    async find(args: { collection: string; where: { handle: { equals: string } } }) {
      if (args.collection !== 'watches') throw new Error('unexpected table')
      return { docs: args.where.handle.equals === 'fpj-cb' ? [{ id: 7, brand: { id: 3 } }] : [] }
    },
    async create(args: { collection: string; data: Record<string, unknown> }) {
      if (args.collection !== 'leads') throw new Error('unexpected table')
      created.push(args.data)
      return { id: created.length, ...args.data }
    },
  }
  return {
    created,
    opened: () => opened,
    payload: async () => {
      opened++
      return db as never
    },
  }
}

const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://zi-app.example/api/quote-lead', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.40', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const AT = Date.parse('2027-03-01T10:00:00.000Z')

async function send(
  body: unknown,
  options: Partial<Parameters<typeof recordQuoteLead>[1]> = {},
  headers: Record<string, string> = {},
  fake = fakePayload(),
) {
  const response = await recordQuoteLead(request(body, headers), {
    payload: fake.payload,
    enabled: true,
    wording: 'placeholder-v0',
    limiter: roomy(),
    floodLimiter: roomy(),
    now: () => AT,
    ...options,
  })
  return { response, fake }
}

describe('recordQuoteLead', () => {
  it('stores a submission with the consent time from the server, the wording version, the watch and its code', async () => {
    const { response, fake } = await send(valid)
    expect(response.status).toBe(201)
    expect(fake.created).toEqual([
      {
        type: 'quote',
        code: 'ZI-fpj-cb',
        watch: 7,
        brand: 3,
        name: 'Test Visitor',
        country: 'AE',
        whatsapp: '+15550100123',
        email: 'visitor@example.test',
        consentAt: '2027-03-01T10:00:00.000Z',
        consentWording: 'placeholder-v0',
      },
    ])
  })

  it('refuses a post without the consent box, and stores nothing', async () => {
    for (const consent of [false, 'on', 'true', 1, undefined]) {
      const { response, fake } = await send({ ...valid, consent })
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'consent is required' })
      expect(fake.created).toEqual([])
    }
  })

  it('refuses any extra field, and stores nothing', async () => {
    for (const extra of [{ assignedTo: 1 }, { type: 'enquiry' }, { consentAt: '2020-01-01' }, { message: 'hello' }, { contact: 'x' }]) {
      const { response, fake } = await send({ ...valid, ...extra })
      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatch(/^field not accepted/)
      expect(fake.created).toEqual([])
    }
  })

  it('needs a name, a WhatsApp number or an email, and a known watch', async () => {
    expect((await send({ ...valid, name: '' })).response.status).toBe(400)
    expect((await send({ ...valid, whatsapp: undefined, email: undefined })).response.status).toBe(400)
    expect((await send({ ...valid, watch: undefined })).response.status).toBe(400)
    expect((await send({ ...valid, watch: '../admin' })).response.status).toBe(400)
    const unknown = await send({ ...valid, watch: 'no-such-watch' })
    expect(unknown.response.status).toBe(400)
    expect(unknown.fake.created).toEqual([])
  })

  it('refuses a flood from one visitor, and a flood spread over many visitors', async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 })
    const fake = fakePayload()
    const statuses: number[] = []
    for (let i = 0; i < 4; i++) statuses.push((await send({ ...valid, email: `flood${i}@example.test` }, { limiter }, {}, fake)).response.status)
    expect(statuses).toEqual([201, 201, 429, 429])
    expect(fake.created).toHaveLength(2)

    const floodLimiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxVisitors: 1 })
    const first = await send(valid, { floodLimiter }, { 'x-forwarded-for': '198.51.100.1' })
    const second = await send(valid, { floodLimiter }, { 'x-forwarded-for': '198.51.100.2' })
    expect([first.response.status, second.response.status]).toEqual([201, 429])
    expect(second.response.headers.get('retry-after')).toMatch(/^[0-9]+$/)
  })

  it('is closed (404) until the owner switches it on, and then opens nothing for a refused post', async () => {
    const off = await send(valid, { enabled: false })
    expect(off.response.status).toBe(404)
    expect(off.fake.opened()).toBe(0)
    for (const [headers, status] of [
      [{ origin: 'https://evil.example' }, 403],
      [{ 'sec-fetch-site': 'cross-site' }, 403],
      [{ 'content-type': 'text/plain' }, 415],
      [{ 'content-type': 'application/x-www-form-urlencoded' }, 415],
    ] as const) {
      const refused = await send(valid, {}, headers)
      expect(refused.response.status).toBe(status)
      expect(refused.fake.opened()).toBe(0)
    }
  })

  it('accepts a post from the storefront through the App Proxy', async () => {
    expect((await send(valid, {}, { origin: 'https://zeuskicks.com' })).response.status).toBe(201)
  })

  it('refuses a large body, a body that is not JSON and one that is not an object', async () => {
    expect((await send('x'.repeat(5_000))).response.status).toBe(413)
    expect((await send({ ...valid, name: 'x'.repeat(3_000) })).response.status).toBe(413)
    expect((await send('{not json')).response.status).toBe(400)
    expect((await send('[1,2]')).response.status).toBe(400)
    expect((await send('null')).response.status).toBe(400)
  })

  it('never puts a visitor detail in an error, and answers no-store', async () => {
    const { response } = await send({ ...valid, consent: false })
    const text = await response.text()
    for (const secret of ['Test Visitor', '+15550100123', 'visitor@example.test']) expect(text).not.toContain(secret)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('parseQuote', () => {
  it('is the lead rules of B-5.8 plus the watch handle', () => {
    expect(parseQuote({ ...valid, whatsapp: '+1 555 010 0123' })).toMatchObject({ ok: true, quote: { whatsapp: '+15550100123', watch: 'fpj-cb' } })
    expect(parseQuote({ ...valid, country: 'XX' })).toMatchObject({ ok: false })
  })
})

describe('the request guard (B-2.4)', () => {
  it('lets the quote route through the App Proxy, as it does the click route, and still guards the rest of /api', () => {
    const env = { NODE_ENV: 'production', ZI_PAGE_GUARD: 'signature' }
    const at = (pathname: string, rawQuery = '') => guardRequest({ pathname, rawQuery, authorization: null, clientAddress: 'x' }, env, Date.now())
    expect(at('/api/quote-lead', 'path_prefix=%2Fapps%2Fzi&signature=x')).toEqual({ pass: true })
    expect(at('/api/enquiry-click', 'path_prefix=%2Fapps%2Fzi&signature=x')).toEqual({ pass: true })
    expect(at('/api/leads', 'path_prefix=%2Fapps%2Fzi&signature=x')).toMatchObject({ pass: false, status: 403 })
    expect(at('/api/quote-lead-other', 'path_prefix=%2Fapps%2Fzi&signature=x')).toMatchObject({ pass: false, status: 403 })
  })
})
