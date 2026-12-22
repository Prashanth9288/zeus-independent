import { createRateLimiter, type RateLimiter } from '../../lib/rate-limit'

// B-2.4, go-live item 2 (Task 7 evidence, list B): the five-try lock protects one account, not many accounts tried
// from one address, so sign-in attempts are also limited per address; and a reset email cannot be asked for again and
// again. The reset limits key on the email as typed, whether or not it has an account, so a refusal tells nobody which
// accounts exist. Only requests from outside (REST, GraphQL) are limited, never the server's own Local API calls.
export const AUTH_LIMITS = {
  signInPerAddress: { limit: 10, windowMs: 60_000 },
  resetPerEmail: { limit: 1, windowMs: 60_000 },
  resetPerAddress: { limit: 5, windowMs: 600_000 },
} as const

export type AuthLimits = { signIn: RateLimiter; resetEmail: RateLimiter; resetAddress: RateLimiter }

export function createAuthLimits(): AuthLimits {
  return {
    signIn: createRateLimiter(AUTH_LIMITS.signInPerAddress),
    resetEmail: createRateLimiter(AUTH_LIMITS.resetPerEmail),
    resetAddress: createRateLimiter(AUTH_LIMITS.resetPerAddress),
  }
}

export type AuthRefusal = { status: 429; message: string; retryAfterS: number }

const refusal = (message: string, retryAfterS: number): AuthRefusal => ({
  status: 429,
  message: `${message} Try again in ${retryAfterS} second${retryAfterS === 1 ? '' : 's'}.`,
  retryAfterS,
})

/** Counts this request and returns a refusal when it is over a limit (nothing is counted for a refused one). */
export function checkAuthRequest(
  limits: AuthLimits,
  operation: string,
  { address, email }: { address: string; email: string },
  now: number,
): AuthRefusal | null {
  if (operation === 'login') {
    const { allowed, retryAfterS } = limits.signIn.allow(address, now)
    return allowed ? null : refusal('Too many sign-in attempts from this address.', retryAfterS)
  }
  if (operation === 'forgotPassword') {
    const key = email.trim().toLowerCase()
    const wait = Math.max(limits.resetAddress.waitS(address, now), limits.resetEmail.waitS(key, now))
    if (wait > 0) return refusal('A password reset was asked for moments ago.', wait)
    limits.resetAddress.allow(address, now)
    limits.resetEmail.allow(key, now)
  }
  return null
}
