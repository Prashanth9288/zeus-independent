import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { verifyAppProxySignature } from '@/server/security/app-proxy-signature'

// B-2.4: Shopify's App Proxy signature (shopify.dev, "Authenticate app proxies"). Done when: a bad signature is
// rejected. The first case is Shopify's own published example (client secret "hush").
const NOW = 1317327555
const EXAMPLE =
  'extra=1&extra=2&shop=shop-name.myshopify.com&logged_in_customer_id=1&path_prefix=%2Fapps%2Fawesome_reviews' +
  '&timestamp=1317327555&signature=4c68c8624d737112c91818c11017d24d334b524cb5c2b8ba08daa056f7395ddb'
const SECRETS = { current: 'hush' }

// Signs a query the way Shopify does, so the tests can build their own requests.
function sign(params: [string, string][], secret = 'hush'): string {
  const grouped = new Map<string, string[]>()
  for (const [k, v] of params) grouped.set(k, [...(grouped.get(k) ?? []), v])
  const message = [...grouped].map(([k, v]) => `${k}=${v.join(',')}`).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).join('')
  const signature = createHmac('sha256', secret).update(message).digest('hex')
  return [...params, ['signature', signature]].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}
const base = (extra: [string, string][] = [], timestamp = String(NOW)): [string, string][] => [
  ...extra,
  ['logged_in_customer_id', ''],
  ['path_prefix', '/apps/zi'],
  ['shop', 'zeus-test.myshopify.com'],
  ['timestamp', timestamp],
]

describe('verifyAppProxySignature', () => {
  it("accepts Shopify's published example and names the shop", () => {
    expect(verifyAppProxySignature(EXAMPLE, SECRETS, NOW)).toEqual({ ok: true, shop: 'shop-name.myshopify.com', secret: 'current' })
  })

  it('accepts a request this test signs, with a plus sign and an encoded space in a value', () => {
    expect(verifyAppProxySignature(sign(base([['q', 'rolex daytona+gold']])), SECRETS, NOW).ok).toBe(true)
  })

  it('rejects a signature made with another secret', () => {
    expect(verifyAppProxySignature(sign(base(), 'not-hush'), SECRETS, NOW)).toMatchObject({ ok: false, status: 401 })
  })

  it('rejects a changed parameter, a missing signature and a repeated signature', () => {
    expect(verifyAppProxySignature(EXAMPLE.replace('extra=2', 'extra=3'), SECRETS, NOW).ok).toBe(false)
    expect(verifyAppProxySignature(EXAMPLE.replace(/&signature=[0-9a-f]+/, ''), SECRETS, NOW).ok).toBe(false)
    expect(verifyAppProxySignature(`${EXAMPLE}&signature=00`, SECRETS, NOW).ok).toBe(false)
  })

  it('rejects a signature of the wrong length or with odd characters without throwing', () => {
    for (const bad of ['', 'abc', 'ü'.repeat(64), '4C68C8624D737112C91818C11017D24D334B524CB5C2B8BA08DAA056F7395DDB']) {
      const query = EXAMPLE.replace(/signature=[0-9a-f]+/, `signature=${encodeURIComponent(bad)}`)
      expect(verifyAppProxySignature(query, SECRETS, NOW)).toMatchObject({ ok: false, status: 401 })
    }
  })

  it('rejects a stale or future timestamp (more than 90 seconds away) and one that is not plain digits', () => {
    expect(verifyAppProxySignature(EXAMPLE, SECRETS, NOW + 91).ok).toBe(false)
    expect(verifyAppProxySignature(EXAMPLE, SECRETS, NOW - 91).ok).toBe(false)
    expect(verifyAppProxySignature(EXAMPLE, SECRETS, NOW + 90).ok).toBe(true)
    expect(verifyAppProxySignature(sign(base([], '1e9')), SECRETS, NOW).ok).toBe(false)
  })

  it('rejects a repeated Shopify parameter, even a bare one', () => {
    expect(verifyAppProxySignature(`${sign(base())}&shop`, SECRETS, NOW).ok).toBe(false)
    expect(verifyAppProxySignature(sign([...base(), ['timestamp', String(NOW)]]), SECRETS, NOW).ok).toBe(false)
  })

  it('rejects a shop that is not a .myshopify.com name', () => {
    const params = base().map(([k, v]): [string, string] => (k === 'shop' ? [k, 'evil.example.com'] : [k, v]))
    expect(verifyAppProxySignature(sign(params), SECRETS, NOW)).toMatchObject({ ok: false, status: 401 })
  })

  it("rejects the ambiguous strings Shopify's guide lists, and accepts its harmless ones", () => {
    for (const extra of [['start_timestamp', '1'], ['r', '1shop=b.myshopify.com']] as [string, string][]) {
      expect(verifyAppProxySignature(sign(base([extra])), SECRETS, NOW).ok).toBe(false)
    }
    for (const extra of [['r', '1shop=b'], ['q', 'workshop=woodworking'], ['pet_shop', '1'], ['customer_timestamp', '1'], ['myshop', '1'], ['shopper', '1']] as [string, string][]) {
      expect(verifyAppProxySignature(sign(base([extra])), SECRETS, NOW).ok).toBe(true)
    }
  })

  it('refuses to check anything without a secret (a setup fault, 500), and tries the previous secret after a change', () => {
    expect(verifyAppProxySignature(EXAMPLE, {}, NOW)).toMatchObject({ ok: false, status: 500 })
    expect(verifyAppProxySignature(EXAMPLE, { current: '' }, NOW)).toMatchObject({ ok: false, status: 500 })
    expect(verifyAppProxySignature(EXAMPLE, { current: 'new-secret', previous: 'hush' }, NOW)).toEqual({ ok: true, shop: 'shop-name.myshopify.com', secret: 'previous' })
  })

  it('treats a malformed percent sign as a failed check, not a crash', () => {
    expect(verifyAppProxySignature(`${EXAMPLE}&x=%E0%A4%A`, SECRETS, NOW)).toMatchObject({ ok: false, status: 401 })
  })
})
