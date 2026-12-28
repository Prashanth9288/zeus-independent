import { createHash, timingSafeEqual } from 'node:crypto'

import { createRateLimiter } from '@/lib/rate-limit'

import { verifyAppProxySignature } from './app-proxy-signature'

// B-2.4: which requests reach a page. src/proxy.ts calls guardRequest() for every request except the built files.
//   signature (production): a page answers only a request Shopify signed (the App Proxy, store.com/apps/zi/...);
//   password (staging):     a page, the admin and the private API answer only with the shared staging password
//                           (B-2.9 sets it), so a stranger sees nothing;
//   off (this computer):    every request goes through; only an explicit ZI_PAGE_GUARD=off outside production.
// Outside staging the admin, the API and the click route keep their own rules (sign-in, access checks, the click
// route's rate limit), and the admin and private API are never served through the App Proxy.
export type PageGuardMode = 'off' | 'password' | 'signature'
export type GuardEnv = Record<string, string | undefined>
export type GuardRequest = {
  pathname: string
  rawQuery: string
  authorization: string | null
  clientAddress: string
}
export type GuardResult = { pass: true } | { pass: false; status: 401 | 403 | 429 | 500; reason: string; retryAfterS?: number }

/**
 * ZI_PAGE_GUARD picks the guard. Anything but "password" or an explicit "off" means signature, so a host that forgets
 * the setting, misspells it or runs the built app with NODE_ENV=development is still guarded. "off" never applies in
 * production.
 */
export function readPageGuardMode(env: GuardEnv): PageGuardMode {
  const asked = (env.ZI_PAGE_GUARD ?? '').trim()
  if (asked === 'password') return 'password'
  if (asked === 'off' && env.NODE_ENV !== 'production') return 'off'
  return 'signature'
}

// Paths with their own rules. /api/enquiry-click, /api/quote-lead (B-6.12, 404 until switched on) and /api/health are
// public; the rest of /api is Payload's API and our admin-only routes, each with its own access check.
const isAdmin = (path: string) => path === '/admin' || path.startsWith('/admin/')
const isApi = (path: string) => path === '/api' || path.startsWith('/api/')
// B-6.6: the save-and-alert route and the two links in its emails (confirm, unsubscribe) are open too.
const PUBLIC_API = new Set([
  '/api/enquiry-click',
  '/api/quote-lead',
  '/api/health',
  '/api/save-alert',
  '/api/save-alert/confirm',
  '/api/save-alert/unsubscribe',
])
const isPublicApi = (path: string) => PUBLIC_API.has(path)
// Only the built files and the image optimiser; every other /_next/ path is guarded like a page.
const isStaticFile = (path: string) => path.startsWith('/_next/static/') || path === '/_next/image' || path === '/favicon.ico'
// The App Proxy adds these to every request it forwards; a direct visitor has no reason to send them.
const cameThroughAppProxy = (rawQuery: string) => /(?:^|[?&])(?:path_prefix|signature)=/.test(rawQuery)

// Ten wrong staging passwords a minute from one address, and a hundred from all addresses together, then a pause, so
// a flood is slowed even when it is spread over many addresses. Use a long random staging password (B-2.9).
const wrongPasswords = createRateLimiter({ limit: 10, windowMs: 60_000 })
const wrongPasswordsEverywhere = createRateLimiter({ limit: 100, windowMs: 60_000, maxVisitors: 1 })
const EVERYWHERE = '*'
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest()

function passwordFrom(authorization: string | null): string | undefined {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '')
  if (!match) return undefined
  const decoded = Buffer.from(match[1], 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  return colon === -1 ? undefined : decoded.slice(colon + 1)
}

export function guardRequest(req: GuardRequest, env: GuardEnv, nowMs: number): GuardResult {
  const { pathname } = req
  if (isStaticFile(pathname)) return { pass: true }
  const adminOrPrivateApi = isAdmin(pathname) || (isApi(pathname) && !isPublicApi(pathname))
  if (adminOrPrivateApi && cameThroughAppProxy(req.rawQuery)) {
    return { pass: false, status: 403, reason: 'the admin is never served through the App Proxy' }
  }
  if (isPublicApi(pathname)) return { pass: true }

  const mode = readPageGuardMode(env)
  if (mode === 'off') return { pass: true }
  // B-2.9: on staging the password also covers the admin and the private API, so a stranger sees nothing and cannot
  // create the first account (whoever creates it becomes the owner). Elsewhere they keep their own sign-in.
  if (adminOrPrivateApi && mode !== 'password') return { pass: true }

  if (mode === 'password') {
    const expected = env.ZI_STAGING_PASSWORD ?? ''
    if (expected === '') return { pass: false, status: 500, reason: 'no staging password is set' }
    const given = passwordFrom(req.authorization)
    if (given === undefined) return { pass: false, status: 401, reason: 'the staging password is needed' }
    // An address that guessed wrong too often waits, even with the right password, so guessing gains nothing.
    const waitS = Math.max(wrongPasswords.waitS(req.clientAddress, nowMs), wrongPasswordsEverywhere.waitS(EVERYWHERE, nowMs))
    if (waitS > 0) return { pass: false, status: 429, reason: 'too many wrong passwords', retryAfterS: waitS }
    if (timingSafeEqual(digest(given), digest(expected))) return { pass: true }
    wrongPasswords.allow(req.clientAddress, nowMs)
    wrongPasswordsEverywhere.allow(EVERYWHERE, nowMs)
    return { pass: false, status: 401, reason: 'the staging password is needed' }
  }

  const verdict = verifyAppProxySignature(
    req.rawQuery,
    { current: env.SHOPIFY_APP_PROXY_SECRET, previous: env.SHOPIFY_APP_PROXY_SECRET_PREVIOUS },
    Math.floor(nowMs / 1000),
  )
  // Optional: our own store only, so a development store that shares the app's secret cannot sign for us.
  const ourShop = (env.SHOPIFY_APP_PROXY_SHOP ?? '').trim()
  if (verdict.ok && ourShop !== '' && verdict.shop !== ourShop) {
    return { pass: false, status: 403, reason: 'signed for another store' }
  }
  if (verdict.ok) return { pass: true }
  return verdict.status === 500
    ? { pass: false, status: 500, reason: verdict.reason }
    : { pass: false, status: 403, reason: verdict.reason }
}
