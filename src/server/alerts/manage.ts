import { createRateLimiter, type RateLimiter } from '../leads/rate-limit'
import { clientAddress, limitKey } from '../security/client-address'
import { UNCONFIRMED_DAYS } from './retention'
import { hashAlertToken, isAlertToken } from './tokens'
import { type StoreSource, openStore } from './types'

// B-6.6 (PUB-15): the two links in the emails, /api/save-alert/confirm and /api/save-alert/unsubscribe. Opening a link
// (GET) only shows a small page with a button; the button (POST) does the work. Mail programs and scanners open links
// by themselves, and must not confirm or end anybody's alert. The token in the link is the only key: the pages read
// nothing else from the request. Unsubscribing works even while save-and-alert is switched off, and deletes the
// contact at once (AP-25). The pages send no referrer, are never cached and ask search engines to skip them.

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
}

const page = (status: number, title: string, body: string, extra: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>` +
      `<body><main><h1>${title}</h1>${body}</main></body></html>`,
    { status, headers: { ...HEADERS, ...extra } },
  )
const button = (label: string) => `<form method="post"><button type="submit">${label}</button></form>`

/**
 * Link clicks: ten per link in ten minutes (a person needs two), and three hundred per connection, which stays roomy
 * when many visitors arrive through one address (the store's App Proxy). A token cannot be guessed anyway.
 */
export const defaultLinkLimiter = createRateLimiter({ limit: 300, windowMs: 10 * 60_000 })
export const defaultTokenLimiter = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 })
const DAY_MS = 86_400_000

type LinkStep =
  | { ok: false; response: Response }
  | { ok: true; method: 'GET' | 'POST'; tokenHash: string }

function firstChecks(request: Request, limiter: RateLimiter, tokenLimiter: RateLimiter, now: number): LinkStep {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST') return { ok: false, response: page(405, 'Not allowed', '<p>Open the link from the email.</p>', { allow: 'GET, POST' }) }
  const wait = (retryAfterS: number): LinkStep => ({
    ok: false,
    response: page(429, 'Please wait', '<p>Too many tries. Please try again in a few minutes.</p>', { 'retry-after': String(retryAfterS) }),
  })
  const allowed = limiter.allow(limitKey(clientAddress(request.headers)), now)
  if (!allowed.allowed) return wait(allowed.retryAfterS)
  const token = new URL(request.url).searchParams.get('token')
  if (!isAlertToken(token)) return { ok: false, response: page(400, 'This link is not complete', '<p>Please open the whole link from the email.</p>') }
  const tokenHash = hashAlertToken(token)
  const mine = tokenLimiter.allow(tokenHash, now)
  if (!mine.allowed) return wait(mine.retryAfterS)
  return { ok: true, method, tokenHash }
}

const failed = () => page(500, 'Something went wrong', '<p>Please try the link again later.</p>')

export async function handleConfirm(
  request: Request,
  {
    store,
    enabled,
    limiter = defaultLinkLimiter,
    tokenLimiter = defaultTokenLimiter,
    now = Date.now,
  }: { store: StoreSource; enabled: boolean; limiter?: RateLimiter; tokenLimiter?: RateLimiter; now?: () => number },
): Promise<Response> {
  if (!enabled) return page(404, 'Not found', '<p>This page is not open.</p>')
  const step = firstChecks(request, limiter, tokenLimiter, now())
  if (!step.ok) return step.response
  if (step.method === 'GET')
    return page(200, 'Confirm your alert', `<p>Press the button to get an email when this watch's market note changes.</p>${button('Confirm my alert')}`)
  try {
    const db = await openStore(store)
    const contact = await db.contactByTokenHash(step.tokenHash)
    if (!contact) return page(404, 'This link is not valid any more', '<p>The request may have expired. You can ask again on the watch page.</p>')
    if (contact.confirmedAt === null) {
      // A request older than the unconfirmed wait is deleted by the retention job; its link stops working at once.
      const made = Date.parse(contact.createdAt)
      if (!Number.isFinite(made) || now() - made > UNCONFIRMED_DAYS * DAY_MS)
        return page(410, 'This link has expired', '<p>Please ask again on the watch page.</p>')
      // Against the newest range: the first alert is for the next change, not for the note already on the page.
      const range = (await db.newestRanges([contact.watchId])).get(contact.watchId) ?? null
      await db.confirm(contact.id, new Date(now()).toISOString(), range)
    }
  } catch {
    console.error('save-alert: a confirmation could not be saved')
    return failed()
  }
  return page(200, 'Your alert is on', "<p>We will email you when this watch's market note changes. Every email has a link to stop.</p>")
}

export async function handleUnsubscribe(
  request: Request,
  {
    store,
    limiter = defaultLinkLimiter,
    tokenLimiter = defaultTokenLimiter,
    now = Date.now,
  }: { store: StoreSource; limiter?: RateLimiter; tokenLimiter?: RateLimiter; now?: () => number },
): Promise<Response> {
  const step = firstChecks(request, limiter, tokenLimiter, now())
  if (!step.ok) return step.response
  if (step.method === 'GET')
    return page(200, 'Stop this alert', `<p>Press the button to stop these emails and delete your address.</p>${button('Unsubscribe')}`)
  try {
    const db = await openStore(store)
    const contact = await db.contactByTokenHash(step.tokenHash)
    if (!contact)
      // Not an error (a second click, or a request already removed), but no claim that something was deleted now.
      return page(200, 'This link is not active', '<p>There is no alert for this link. If you unsubscribed before, your address is already deleted.</p>')
    await db.remove(contact.id)
  } catch {
    console.error('save-alert: an unsubscribe could not be saved')
    return failed()
  }
  return page(200, 'You are unsubscribed', '<p>We will not email you about this watch again, and your address is deleted.</p>')
}
