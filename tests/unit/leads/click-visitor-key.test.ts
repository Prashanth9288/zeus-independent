import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { createRateLimiter } from '@/server/leads/rate-limit'
import { recordClick, visitorKey } from '@/server/leads/record-click'

// B-1.16 early pass (finding V-F1 / S-F2): the open click route counts visitors with B-2.4's rule
// (src/server/security/client-address.ts): the host's own x-real-ip, else the LAST x-forwarded-for hop, the one the
// host added. Everything to the left of it was written by the caller, so a script that sends a new made-up first hop
// on every request must still be counted as one visitor.

const key = (headers: Record<string, string>) =>
  visitorKey(new Request('https://app.example.test/api/enquiry-click', { method: 'POST', headers }))

describe('visitorKey (B-2.4 rule)', () => {
  it('ignores the made-up hops a caller puts in front of the host-added address', () => {
    expect(key({ 'x-forwarded-for': '10.0.0.1, 203.0.113.7' })).toBe(key({ 'x-forwarded-for': '10.0.0.2, 203.0.113.7' }))
    expect(key({ 'x-forwarded-for': '10.0.0.1, 203.0.113.7' })).toBe('203.0.113.7')
  })

  it("prefers the host's own x-real-ip over any forwarded hop", () => {
    expect(key({ 'x-real-ip': '198.51.100.9', 'x-forwarded-for': '6.6.6.6, 7.7.7.7' })).toBe('198.51.100.9')
  })

  it('stays short, counts an IPv6 /64 as one visitor, and says unknown when nothing is sent', () => {
    expect(key({ 'x-forwarded-for': `1.1.1.1, ${'a'.repeat(5_000)}` }).length).toBeLessThanOrEqual(64)
    expect(key({ 'x-real-ip': '2001:db8:1:2:aaaa::1' })).toBe(key({ 'x-real-ip': '2001:db8:1:2:bbbb::9' }))
    expect(key({ 'x-real-ip': '2001:db8:1:2::1' })).not.toBe(key({ 'x-real-ip': '2001:db8:1:3::1' }))
    expect(key({})).toBe('unknown')
  })
})

describe('recordClick flood limit', () => {
  it('refuses the eleventh click in a minute even when each one carries a new made-up first hop', async () => {
    const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 })
    // Never reached: every click below stops at the content-type check (415) or the limit (429).
    const payload = {} as Payload
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const request = new Request('https://app.example.test/api/enquiry-click', {
        method: 'POST',
        headers: { 'content-type': 'application/xml', 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` },
        body: '<click/>',
      })
      statuses.push((await recordClick(request, { payload, limiter, now: () => 1_000 })).status)
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(415))
    expect(statuses[10]).toBe(429)
  })
})
