import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CONSENT_WORDING_VERSION } from '@/features/quote-form'

// B-6.12 (LEAD-4): the route file's own wiring. The other quote tests pass `enabled` straight into recordQuoteLead, so
// this file is what keeps route.ts from opening the form before the owner's yes (AP-40): only ZI_QUOTE_FORM=on opens
// it, and while it is closed the database is never opened. Made-up test contacts only.
const valid = { name: 'Test Visitor', country: 'AE', whatsapp: '+15550100123', email: 'visitor@example.test', consent: true, watch: 'fpj-cb' }
const found = vi.fn()
const created = vi.fn()
const opened = vi.fn()

const post = (headers: Record<string, string> = {}) =>
  new Request('https://zi-app.example/api/quote-lead', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.41', ...headers },
    body: JSON.stringify(valid),
  })

describe('POST /api/quote-lead, the route file', () => {
  beforeEach(() => {
    vi.resetModules()
    for (const fn of [found, created, opened]) fn.mockReset()
    found.mockResolvedValue({ docs: [{ id: 7, handle: 'fpj-cb', status: 'active', brand: { id: 3 } }] })
    created.mockResolvedValue({ id: 1 })
    vi.doMock('@payload-config', () => ({ default: Promise.resolve({}) }))
    vi.doMock('payload', () => ({
      getPayload: async () => {
        opened()
        return { find: found, create: created }
      },
    }))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('exports POST and nothing else that answers a request', async () => {
    const route = await import('@/app/api/quote-lead/route')
    expect(typeof route.POST).toBe('function')
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) expect(route, method).not.toHaveProperty(method)
  })

  it.each([undefined, '', 'off', 'true', '1', '0', 'yes', 'ON'])(
    'answers 404 and opens no database while ZI_QUOTE_FORM is %s',
    async (value) => {
      vi.stubEnv('ZI_QUOTE_FORM', value)
      const { POST } = await import('@/app/api/quote-lead/route')
      expect((await POST(post({ origin: 'https://zeuskicks.com' }))).status).toBe(404)
      expect(opened).not.toHaveBeenCalled()
      expect(created).not.toHaveBeenCalled()
    },
  )

  it('once switched on, still refuses another website and stores a storefront request with the wording version', async () => {
    vi.stubEnv('ZI_QUOTE_FORM', 'on')
    const { POST } = await import('@/app/api/quote-lead/route')
    expect((await POST(post({ origin: 'https://other.example' }))).status).toBe(403)
    expect(opened).not.toHaveBeenCalled()

    expect((await POST(post({ origin: 'https://zeuskicks.com' }))).status).toBe(201)
    expect(created).toHaveBeenCalledTimes(1)
    expect(created.mock.calls[0][0]).toMatchObject({
      collection: 'leads',
      overrideAccess: true,
      data: { type: 'quote', watch: 7, consentWording: CONSENT_WORDING_VERSION },
    })
  })
})
