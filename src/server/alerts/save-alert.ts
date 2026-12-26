import { isValidHandle } from '../../domain/rules/handle'
import { EMAIL } from '../leads/customers'
import { originAllowed, readLimited } from '../leads/record-click'
import { createRateLimiter, type RateLimiter } from '../leads/rate-limit'
import { clientAddress, limitKey } from '../security/client-address'
import { confirmationEmail } from './emails'
import { alertLinks, alertToken, hashAlertToken, newAlertNonce } from './tokens'
import { type Mailer, type StoreSource, openStore } from './types'

// B-6.6 (PUB-15): POST /api/save-alert, the save control's route. One of the few open routes (section 8.2); it goes
// live only after the owner's yes (AP-40, ZI_SAVE_ALERTS=on) and answers 404 until then. It trusts nothing:
//  - exactly an email, the consent box (true) and the watch the control was opened from, which must be a live watch;
//    any other field is refused, and nothing is stored without consent;
//  - the consent time is the server's clock, and the wording version the visitor saw is stored beside it;
//  - a new contact is only a request: it gets one email with a confirmation link and gets no alert until its owner
//    clicks it (so nobody can sign a stranger up). A repeat for the same email and watch answers the same and sends
//    nothing (so the route cannot be used to fill someone's inbox, and does not tell whether an address is known);
//  - posts only from the storefront, only as JSON, small bodies only; limits per visitor (every post, and stored
//    requests) and for everybody together, as the quote form's route (B-6.12) does;
//  - a database or email failure answers 500 with a fixed message, and the log gets a fixed line without the address.

export type SaveAlert = { email: string; watch: string }
type Parsed = { ok: true; alert: SaveAlert } | { ok: false; error: string }

const FIELDS = new Set(['email', 'consent', 'watch'])

export function parseSaveAlert(body: unknown): Parsed {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'the body must be a JSON object' }
  const fields = body as Record<string, unknown>
  const extra = Object.keys(fields).find((key) => !FIELDS.has(key))
  if (extra !== undefined) return { ok: false, error: 'only email, consent and watch are accepted' }
  if (fields.consent !== true) return { ok: false, error: 'the consent box must be ticked' }
  // The quote form's rule for an address (src/server/leads/customers.ts).
  const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
  if (email.length > 254 || !EMAIL.test(email) || email.includes('..')) return { ok: false, error: 'email is not an email address' }
  if (!isValidHandle(fields.watch)) return { ok: false, error: 'watch must be a handle' }
  return { ok: true, alert: { email, watch: fields.watch } }
}

const MAX_BODY_BYTES = 1_024
const EVERYBODY = 'everybody'

const reply = (status: number, error?: string, headers: Record<string, string> = {}) =>
  new Response(error ? JSON.stringify({ error }) : null, {
    status,
    headers: { 'cache-control': 'no-store', ...(error ? { 'content-type': 'application/json' } : {}), ...headers },
  })
const tooMany = (retryAfterS: number) => reply(429, 'too many alert requests; try again later', { 'retry-after': String(retryAfterS) })
const notSaved = () => reply(500, 'the alert could not be saved; please try again later')

/** Stored requests: three per visitor in ten minutes, sixty for everybody together in an hour. */
export const defaultAlertVisitorLimiter = createRateLimiter({ limit: 3, windowMs: 10 * 60_000 })
export const defaultAlertFloodLimiter = createRateLimiter({ limit: 60, windowMs: 60 * 60_000, maxVisitors: 1 })
/** Every post, refused or not: twenty per visitor in ten minutes. */
export const defaultAlertAttemptLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60_000 })

export async function recordSaveAlert(
  request: Request,
  {
    store,
    send,
    enabled,
    wording,
    base,
    secret,
    limiter = defaultAlertVisitorLimiter,
    floodLimiter = defaultAlertFloodLimiter,
    attemptLimiter = defaultAlertAttemptLimiter,
    now = Date.now,
    nonce = newAlertNonce,
  }: {
    store: StoreSource
    send: Mailer
    enabled: boolean
    wording: string
    /** The public address the links are built on (readPublicBase()). */
    base: string
    /** The server's secret (PAYLOAD_SECRET) the link tokens are made with. */
    secret: string
    limiter?: RateLimiter
    floodLimiter?: RateLimiter
    attemptLimiter?: RateLimiter
    now?: () => number
    nonce?: () => string
  },
): Promise<Response> {
  if (!enabled) return reply(404, 'not found')
  if (secret === '') {
    console.error('save-alert: PAYLOAD_SECRET is not set, so no link can be made')
    return notSaved()
  }
  if (!originAllowed(request)) return reply(403, 'alert requests are accepted only from the storefront')

  const at = now()
  const visitor = limitKey(clientAddress(request.headers))
  const wait = Math.max(limiter.waitS(visitor, at), floodLimiter.waitS(EVERYBODY, at))
  if (wait > 0) return tooMany(wait)
  const attempt = attemptLimiter.allow(visitor, at)
  if (!attempt.allowed) return tooMany(attempt.retryAfterS)

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return reply(415, 'send the alert request as JSON')
  const text = await readLimited(request, MAX_BODY_BYTES)
  if (text === null) return reply(413, 'the alert request is too large')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return reply(400, 'the body must be JSON')
  }
  const parsed = parseSaveAlert(body)
  if (!parsed.ok) return reply(400, parsed.error)
  const { alert } = parsed

  let db: Awaited<ReturnType<typeof openStore>>
  let watch: Awaited<ReturnType<typeof db.liveWatch>>
  try {
    db = await openStore(store)
    watch = await db.liveWatch(alert.watch)
  } catch {
    console.error('save-alert: the watches table could not be read')
    return notSaved()
  }
  if (!watch) return reply(400, 'unknown watch')

  // Looked at again first, as the quote route does: posts in a burst may all have passed the first look.
  const everybodyWaits = floodLimiter.waitS(EVERYBODY, at)
  if (everybodyWaits > 0) return tooMany(everybodyWaits)
  const mine = limiter.allow(visitor, at)
  if (!mine.allowed) return tooMany(mine.retryAfterS)
  const everybody = floodLimiter.allow(EVERYBODY, at)
  if (!everybody.allowed) return tooMany(everybody.retryAfterS)

  const tokenNonce = nonce()
  const token = alertToken(secret, tokenNonce)
  let id: number | null
  try {
    id = await db.addContact({
      email: alert.email,
      watchId: watch.id,
      tokenNonce,
      tokenHash: hashAlertToken(token),
      consentAt: new Date(at).toISOString(),
      consentWording: wording,
    })
  } catch {
    console.error('save-alert: the alert request could not be stored')
    return notSaved()
  }
  // Already asked for: the same answer, and no second email.
  if (id === null) return reply(201)

  let sent = false
  try {
    sent = await send(confirmationEmail({ to: alert.email, watchName: watch.name, links: alertLinks(base, token) }))
  } catch {
    sent = false
  }
  if (!sent) {
    // No request is kept that its owner could never confirm, so a later try sends a new email.
    try {
      await db.remove(id)
    } catch {
      console.error('save-alert: an unconfirmable request could not be removed (the retention job removes it later)')
    }
    console.error('save-alert: the confirmation email could not be sent')
    return reply(500, 'the confirmation email could not be sent; please try again later')
  }
  return reply(201)
}
