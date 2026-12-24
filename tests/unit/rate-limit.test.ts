import { describe, expect, it } from 'vitest'

import { createRateLimiter } from '@/lib/rate-limit'
import { createRateLimiter as fromLeads } from '@/server/leads/rate-limit'

// B-2.4: the one in-memory limiter (public forms, sign-in, the staging password). B-2.2's click route keeps its import.
describe('createRateLimiter', () => {
  it('lets the limit through in the window, then slows the next one and says how long to wait', () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 })
    for (let i = 0; i < 3; i++) expect(limiter.allow('a', 1_000).allowed).toBe(true)
    expect(limiter.allow('a', 1_000)).toEqual({ allowed: false, retryAfterS: 60 })
    expect(limiter.allow('b', 1_000).allowed).toBe(true)
    expect(limiter.allow('a', 61_001).allowed).toBe(true)
  })

  it('waitS() reports the wait without counting a try', () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000 })
    expect(limiter.waitS('a', 0)).toBe(0)
    limiter.allow('a', 0)
    expect(limiter.waitS('a', 0)).toBe(0)
    limiter.allow('a', 0)
    expect(limiter.waitS('a', 4_000)).toBe(6)
    expect(limiter.waitS('a', 4_000)).toBe(6) // asking twice counts nothing
    expect(limiter.waitS('a', 10_000)).toBe(0)
  })

  it('keeps a bounded number of visitors', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxVisitors: 3 })
    for (const key of ['a', 'b', 'c', 'd']) limiter.allow(key, 0)
    expect(limiter.size()).toBe(3)
  })

  it('is the same limiter the click route uses', () => {
    expect(fromLeads).toBe(createRateLimiter)
  })
})
