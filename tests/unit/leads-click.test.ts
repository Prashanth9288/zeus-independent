import { describe, expect, it } from 'vitest'

import { OFFERED_CURRENCIES } from '@/domain/currency'
import { createRateLimiter } from '@/server/leads/rate-limit'
import { originAllowed, parseClick, visitorKey } from '@/server/leads/record-click'

// B-2.2 (LEAD-1): what the public click endpoint accepts. Exactly the click fields; never a name, a phone number or
// any contact detail; the code is worked out from the click, never taken on trust.
describe('parseClick', () => {
  it('accepts an enquiry click and works out its code', () => {
    expect(
      parseClick({
        type: 'enquiry',
        watch: 'halios-1',
        brand: 'halios',
        page: '/watches/halios-1',
        currency: 'EUR',
        utmSource: 'instagram',
      }),
    ).toEqual({
      ok: true,
      click: {
        type: 'enquiry',
        code: 'ZI-halios-1',
        watch: 'halios-1',
        brand: 'halios',
        page: '/watches/halios-1',
        currency: 'EUR',
        utmSource: 'instagram',
      },
    })
  })
  it('accepts a sell click with or without a watch', () => {
    expect(parseClick({ type: 'sell', watch: 'halios-1' })).toMatchObject({
      ok: true,
      click: { code: 'ZI-SELL-halios-1' },
    })
    expect(parseClick({ type: 'sell', brand: 'halios' })).toMatchObject({
      ok: true,
      click: { code: 'ZI-SELL', brand: 'halios' },
    })
  })
  it('accepts a code that matches the click, and refuses one that does not', () => {
    expect(parseClick({ type: 'enquiry', watch: 'halios-1', code: 'ZI-halios-1' }).ok).toBe(true)
    expect(parseClick({ type: 'enquiry', watch: 'halios-1', code: 'ZI-other' })).toEqual({
      ok: false,
      error: expect.stringMatching(/code/),
    })
  })
  it.each([
    'name',
    'contact',
    'phone',
    'email',
    'country',
    'consentAt',
    'assignedTo',
    'ip',
    '__proto__extra',
  ])('refuses any other field (%s): a click never carries personal details', (field) => {
    expect(parseClick({ type: 'enquiry', watch: 'halios-1', [field]: 'x' })).toEqual({
      ok: false,
      error: expect.stringMatching(/field/),
    })
  })
  it.each([
    ['not an object', 'enquiry'],
    ['an array', [{ type: 'enquiry' }]],
    ['null', null],
    ['an unknown type', { type: 'quote', watch: 'halios-1' }],
    ['an enquiry with no watch', { type: 'enquiry' }],
    ['a handle with capitals', { type: 'enquiry', watch: 'Halios-1' }],
    ['a handle that is not text', { type: 'enquiry', watch: 12 }],
    ['a brand that is not a handle', { type: 'sell', brand: 'a b' }],
    ['a page that is not a path', { type: 'enquiry', watch: 'h', page: 'https://evil.example/x' }],
    ['a page that is too long', { type: 'enquiry', watch: 'h', page: `/${'a'.repeat(300)}` }],
    ['a currency that is not three capitals', { type: 'enquiry', watch: 'h', currency: 'usd' }],
    ['a currency the site never offers', { type: 'enquiry', watch: 'h', currency: 'XXX' }],
    ['a currency that is not text', { type: 'enquiry', watch: 'h', currency: ['USD'] }],
    ['a utm source that is not text', { type: 'enquiry', watch: 'h', utmSource: 7 }],
  ])('refuses %s', (_why, body) => {
    expect(parseClick(body).ok).toBe(false)
  })
})

it.each(OFFERED_CURRENCIES)('accepts %s, a currency the switcher can offer (issue 119)', (currency) => {
  expect(parseClick({ type: 'enquiry', watch: 'h', currency })).toEqual({ ok: true, click: { type: 'enquiry', code: 'ZI-h', watch: 'h', currency } })
})

it.each(['<script>', '', 'Instagram Story', 'a'.repeat(101)])(
  'keeps the click but leaves out a utm source it cannot store (%s): a campaign link must not lose the enquiry',
  (utmSource) => {
    const parsed = parseClick({ type: 'enquiry', watch: 'h', utmSource })
    expect(parsed).toEqual({ ok: true, click: { type: 'enquiry', code: 'ZI-h', watch: 'h' } })
  },
)

describe('originAllowed', () => {
  const own = 'https://app.example.test/api/enquiry-click'
  it.each([
    [{}, true],
    [{ origin: 'https://app.example.test' }, true],
    [{ origin: 'https://zeuskicks.com', 'sec-fetch-site': 'cross-site' }, true],
    [{ origin: 'https://www.zeuskicks.com' }, true],
    [{ 'sec-fetch-site': 'same-origin' }, true],
    [{ origin: 'https://evil.example' }, false],
    [{ origin: 'https://zeuskicks.com.evil.example' }, false],
    [{ origin: 'null' }, false],
    [{ 'sec-fetch-site': 'cross-site' }, false],
  ] as const)('%j is allowed: %s', (headers, allowed) => {
    expect(originAllowed(new Request(own, { method: 'POST', headers }))).toBe(allowed)
  })
})

describe('visitorKey', () => {
  const key = (headers: Record<string, string>) =>
    visitorKey(new Request('https://app.example.test/x', { headers }))
  // B-1.16: the last hop (the one the host added), not the first (the caller can write it); B-2.4's rule.
  it('uses the last forwarded address, short and trimmed', () => {
    expect(key({ 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' })).toBe('10.0.0.1')
    expect(key({ 'x-forwarded-for': 'a'.repeat(5_000) }).length).toBeLessThanOrEqual(64)
    expect(key({})).toBe('unknown')
  })
  it('counts one IPv6 network (/64) as one visitor', () => {
    expect(key({ 'x-forwarded-for': '2001:db8:1:2:aaaa::1' })).toBe(
      key({ 'x-forwarded-for': '2001:db8:1:2:bbbb::9' }),
    )
    expect(key({ 'x-forwarded-for': '2001:db8:1:2::1' })).not.toBe(
      key({ 'x-forwarded-for': '2001:db8:1:3::1' }),
    )
  })
})

describe('createRateLimiter', () => {
  it('lets a visitor through up to the limit in the window, then refuses with the seconds to wait', () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 })
    for (let i = 0; i < 3; i++) expect(limiter.allow('a', 1_000 + i).allowed).toBe(true)
    expect(limiter.allow('a', 1_010)).toEqual({ allowed: false, retryAfterS: 60 })
    expect(limiter.allow('b', 1_010).allowed).toBe(true)
    expect(limiter.allow('a', 61_001).allowed).toBe(true)
  })
  it('keeps a bounded number of visitors in memory', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxVisitors: 100 })
    for (let i = 0; i < 1_000; i++) limiter.allow(`v${i}`, 5)
    expect(limiter.size()).toBeLessThanOrEqual(100)
  })
})
