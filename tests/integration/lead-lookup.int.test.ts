import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { GET } from '@/app/api/lead-lookup/route'
import type { Brand, Lead, Watch } from '@/payload-types'
import { leadLookupResponse, MAX_CLICKS } from '@/server/leads/lookup'

import { signInToken } from './sign-in'

// B-2.12 (PRD LEAD-2): GET /api/lead-lookup?code=ZI-... against a real database. A sales user signed in with the
// admin cookie finds the watch, its brand and the clicks stored with exactly that code, newest first, at most 50;
// a lead's name and contact never leave the server; editor, the importer's API key and signed-out callers are
// refused. Passwords, keys and contact details below are test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'
const API_KEY = 'test-only-api-key-0000000000000000'
const payload = await getPayload({ config })

let watchId: number
const tokens = {} as Record<'owner' | 'editor' | 'sales', string>

// B-2.4: the token now arrives only in the zi-token cookie.
const login = (email: string) => signInToken(email, PASSWORD)
const lookup = (code: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/lead-lookup?code=${encodeURIComponent(code)}`, { headers })
// A browser's fetch from the admin screen sends Sec-Fetch-Site; Payload's CSRF check accepts the cookie only then.
const sameSite = { 'sec-fetch-site': 'same-origin' }
const asSales = () => ({ cookie: `zi-token=${tokens.sales}`, ...sameSite })
const click = (data: Partial<Lead> & { code: string }) =>
  payload.create({ collection: 'leads', data: { type: 'enquiry', ...data } as Lead })

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales'] as const) {
    await payload.create({ collection: 'users', data: { email: `${role}-lookup@example.test`, password: PASSWORD, role } })
    tokens[role] = await login(`${role}-lookup@example.test`)
  }
  await payload.create({
    collection: 'users',
    data: { email: 'system-lookup@example.test', password: PASSWORD, role: 'system', enableAPIKey: true, apiKey: API_KEY },
  })

  const brandId = (await payload.create({ collection: 'brands', data: { handle: 'halios', name: 'Halios' } as Brand })).id
  watchId = (
    await payload.create({
      collection: 'watches',
      data: { handle: 'halios-1', brand: brandId, title: 'Seaforth', reference: 'SF-1' } as Watch,
    })
  ).id
  await payload.create({ collection: 'watches', data: { handle: 'halios-many', brand: brandId, title: 'Many' } as Watch })

  // Stored oldest first, so only a newest-first read returns them in the order the test expects.
  await click({ code: 'ZI-halios-1', watch: watchId, brand: brandId, country: 'DE', createdAt: '2026-12-01T10:00:00.000Z' })
  await click({
    code: 'ZI-halios-1',
    watch: watchId,
    brand: brandId,
    country: 'IN',
    currency: 'INR',
    name: 'Test Person',
    contact: '+10000000000',
    createdAt: '2026-12-02T10:00:00.000Z',
  })
  // A near miss: a longer code that starts with the one looked up must not be returned for it.
  await click({ code: 'ZI-halios-10', country: 'FR', createdAt: '2026-12-05T10:00:00.000Z' })
  await click({ code: 'ZI-SELL-halios-1', type: 'sell', watch: watchId, brand: brandId, createdAt: '2026-12-03T10:00:00.000Z' })
  await click({ code: 'ZI-SELL', type: 'sell', page: '/sell', createdAt: '2026-12-04T10:00:00.000Z' })
  for (let i = 0; i < MAX_CLICKS + 1; i++) await click({ code: 'ZI-halios-many' })
})

describe('LEAD-2: who may look up a code', () => {
  it('sales, signed in with the admin cookie, gets 200 through the real route, never cached', async () => {
    const response = await GET(lookup('ZI-halios-1', asSales()))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  // B-2.4 go-live item 1 (cookie-only token order): this test used to sign the owner in with a JWT header. Only the
  // cookie signs a request in now, so the owner's cookie gets 200 and the same token in a header is refused.
  it('the owner, signed in with the cookie, gets 200; the same token in a JWT header is refused (401)', async () => {
    const withCookie = await leadLookupResponse(payload, lookup('ZI-halios-1', { cookie: `zi-token=${tokens.owner}`, ...sameSite }))
    expect(withCookie.status).toBe(200)
    const withHeader = await leadLookupResponse(payload, lookup('ZI-halios-1', { authorization: `JWT ${tokens.owner}` }))
    expect(withHeader.status).toBe(401)
  })

  it.each([
    ['signed out', () => ({}), 401],
    ['editor', () => ({ cookie: `zi-token=${tokens.editor}`, ...sameSite }), 403],
    ['the sales cookie sent from another site', () => ({ cookie: `zi-token=${tokens.sales}`, 'sec-fetch-site': 'cross-site' }), 401],
    ['the importer with its API key', () => ({ authorization: `users API-Key ${API_KEY}` }), 403],
    ['a made-up token', () => ({ cookie: 'zi-token=not-a-real-token', ...sameSite }), 401],
  ] as const)('%s is refused', async (_who, headers, status) => {
    // Headers are built when the test runs: the tokens exist only after beforeAll.
    const response = await leadLookupResponse(payload, lookup('ZI-halios-1', headers()))
    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).not.toContain('Seaforth')
  })
})

describe('LEAD-2: what the lookup returns', () => {
  it('the watch with its brand name and only the clicks with exactly that code, newest first', async () => {
    const body = await (await leadLookupResponse(payload, lookup('ZI-halios-1', asSales()))).json()
    expect(body).toMatchObject({
      code: 'ZI-halios-1',
      kind: 'enquiry',
      watch: { id: watchId, handle: 'halios-1', title: 'Seaforth', reference: 'SF-1', brand: { name: 'Halios' } },
      photos: [],
      truncated: false,
    })
    expect(body.clicks.map((c: { country: string | null }) => c.country)).toEqual(['IN', 'DE'])
    expect(body.clicks[0]).toMatchObject({ type: 'enquiry', currency: 'INR', createdAt: '2026-12-02T10:00:00.000Z' })
  })

  it("never sends a lead's name, contact, consent or assignee", async () => {
    const text = await (await leadLookupResponse(payload, lookup('ZI-halios-1', asSales()))).text()
    expect(text).not.toContain('Test Person')
    expect(text).not.toContain('+10000000000')
    // Each click carries exactly these fields (the brand's own "name" is the only name in the answer).
    for (const row of JSON.parse(text).clicks)
      expect(Object.keys(row).sort()).toEqual(['country', 'createdAt', 'currency', 'id', 'page', 'type', 'utmSource'])
  })

  it('a code typed with spaces and a lower-case prefix finds the same record', async () => {
    const body = await (await leadLookupResponse(payload, lookup('  zi-halios-1 ', asSales()))).json()
    expect(body.code).toBe('ZI-halios-1')
    expect(body.clicks).toHaveLength(2)
  })

  it('ZI-SELL-{handle} finds the watch and only its sell clicks', async () => {
    const body = await (await leadLookupResponse(payload, lookup('ZI-SELL-halios-1', asSales()))).json()
    expect(body).toMatchObject({ kind: 'sell', watch: { handle: 'halios-1' } })
    expect(body.clicks).toHaveLength(1)
    expect(body.clicks[0].createdAt).toBe('2026-12-03T10:00:00.000Z')
  })

  it('ZI-SELL has no watch and returns only the general sell clicks', async () => {
    const body = await (await leadLookupResponse(payload, lookup('ZI-SELL', asSales()))).json()
    expect(body).toMatchObject({ kind: 'sell-general', watch: null })
    expect(body.clicks).toHaveLength(1)
    expect(body.clicks[0]).toMatchObject({ type: 'sell', page: '/sell' })
  })

  it('more than 50 clicks: the newest 50 and a truncated flag', async () => {
    const body = await (await leadLookupResponse(payload, lookup('ZI-halios-many', asSales()))).json()
    expect(body.clicks).toHaveLength(MAX_CLICKS)
    expect(body.truncated).toBe(true)
  })

  it('a code for no watch and no click is 404; a code that is not a ZI- code is 400', async () => {
    expect((await leadLookupResponse(payload, lookup('ZI-no-such-watch', asSales()))).status).toBe(404)
    expect((await leadLookupResponse(payload, lookup('halios-1', asSales()))).status).toBe(400)
  })
})
