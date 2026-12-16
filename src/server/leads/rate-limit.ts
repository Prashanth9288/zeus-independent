// B-2.2 (LEAD-1): a per-visitor limit on the public click endpoint. It lives in the server process's memory, so on
// several server instances each one counts on its own; that still stops a flood from one visitor reaching the
// database, which is its job. The number of visitors kept is bounded, so the memory it uses is too.
export type RateLimiter = {
  allow(key: string, now: number): { allowed: boolean; retryAfterS: number }
  size(): number
}

export function createRateLimiter({
  limit,
  windowMs,
  maxVisitors = 10_000,
}: {
  limit: number
  windowMs: number
  maxVisitors?: number
}): RateLimiter {
  const hits = new Map<string, number[]>()
  return {
    allow(key, now) {
      const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs)
      if (recent.length >= limit) {
        hits.set(key, recent)
        return {
          allowed: false,
          retryAfterS: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)),
        }
      }
      recent.push(now)
      hits.delete(key) // re-insert, so the Map's order is least recently seen first
      hits.set(key, recent)
      while (hits.size > maxVisitors) hits.delete(hits.keys().next().value as string)
      return { allowed: true, retryAfterS: 0 }
    },
    size: () => hits.size,
  }
}
