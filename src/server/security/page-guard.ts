import { createHash, timingSafeEqual } from 'node:crypto'

import { createRateLimiter } from '@/lib/rate-limit'

import { verifyAppProxySignature } from './app-proxy-signature'

// B-2.4: which requests reach a page. src/proxy.ts calls guardRequest() for every request except the built files.
//   signature (production): a page answers only a request Shopify signed (the App Proxy, store.com/apps/zi/...);
//   password (staging):     a page answers only with the shared staging password (B-2.9 sets it);
//   off (this computer):    every request goes through.
// The admin, the API and the click route keep their own rules (sign-in, access checks, the click route's rate limit),
// and the admin and private API are never served through the App Proxy.
export type PageGuardMode = 'off' | 'password' | 'signature'
export type GuardEnv = Record<string, string | undefined>
export type GuardRequest = {
  pathname: string
  rawQuery: string
  authorization: string | null
  clientAddress: string
}
export type GuardResult = { pass: true } | { pass: false; status: 401 | 403 | 429 | 500; reason: string; retryAfterS?: number }

const MODES: readonly PageGuardMode[] = ['off', 'password', 'signature']

/** ZI_PAGE_GUARD picks the guard. Production never runs open: "off", empty or a misspelling there means signature. */
export function readPageGuardMode(env: GuardEnv): PageGuardMode {
  const production = env.NODE_ENV === 'production'
  const asked = (env.ZI_PAGE_GUARD ?? '').trim() as PageGuardMode
  if (!MODES.includes(asked)) return production ? 'signature' : 'off'
  if (asked === 'off' && production) return 'signature'
  return asked
}

// Paths with their own rules. /api/enquiry-click and /api/health are public; the rest of /api is Payload's API and our
// admin-only routes, each with its own access check.
const isAdmin = (path: string) => path === '/admin' || path.startsWith('/admin/')
const isApi = (path: string) => path === '/api' || path.startsWith('/api/')
const isPublicApi = (path: string) => path === '/api/enquiry-click' || path === '/api/health'
const isStaticFile = (path: string) => path.startsWith('/_next/') || path === '/favicon.ico'
// The App Proxy adds these to every request it forwards; a direct visitor has no reason to send them.
const cameThroughAppProxy = (rawQuery: string) => /(?:^|[?&])(?:path_prefix|signature)=/.test(rawQuery)

// Ten wrong staging passwords a minute from one address, then a pause (go-live item: a flood is slowed).
const wrongPasswords = createRateLimiter({ limit: 10, windowMs: 60_000 })
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest()

function passwordFrom(authorization: string | null): string | undefined {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(authorization ?? '')
  if (!match) return undefined
  const decoded = Buffer.from(match[1], 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  return colon === -1 ? undefined : decoded.slice(colon + 1)
}

export function guardRequest(req: GuardRequest, env: GuardEnv, nowMs: number): GuardResult {
  const { pathname } = req
  if (isStaticFile(pathname)) return { pass: true }
  if (isAdmin(pathname) || (isApi(pathname) && !isPublicApi(pathname))) {
    return cameThroughAppProxy(req.rawQuery)
      ? { pass: false, status: 403, reason: 'the admin is never served through the App Proxy' }
      : { pass: true }
  }
  if (isPublicApi(pathname)) return { pass: true }

  const mode = readPageGuardMode(env)
  if (mode === 'off') return { pass: true }

  if (mode === 'password') {
    const expected = env.ZI_STAGING_PASSWORD ?? ''
    if (expected === '') return { pass: false, status: 500, reason: 'no staging password is set' }
    const given = passwordFrom(req.authorization)
    if (given === undefined) return { pass: false, status: 401, reason: 'the staging password is needed' }
    // An address that guessed wrong too often waits, even with the right password, so guessing gains nothing.
    const waitS = wrongPasswords.waitS(req.clientAddress, nowMs)
    if (waitS > 0) return { pass: false, status: 429, reason: 'too many wrong passwords', retryAfterS: waitS }
    if (timingSafeEqual(digest(given), digest(expected))) return { pass: true }
    wrongPasswords.allow(req.clientAddress, nowMs)
    return { pass: false, status: 401, reason: 'the staging password is needed' }
  }

  const verdict = verifyAppProxySignature(
    req.rawQuery,
    { current: env.SHOPIFY_APP_PROXY_SECRET, previous: env.SHOPIFY_APP_PROXY_SECRET_PREVIOUS },
    Math.floor(nowMs / 1000),
  )
  if (verdict.ok) return { pass: true }
  return verdict.status === 500
    ? { pass: false, status: 500, reason: verdict.reason }
    : { pass: false, status: 403, reason: verdict.reason }
}
