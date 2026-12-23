import type { Payload } from 'payload'

import { isValidHandle } from '../../domain/rules/handle'
import { clientAddress, limitKey } from '../security/client-address'
import { type Lead, parseLead } from './customers'
import { createRateLimiter, type RateLimiter } from './rate-limit'
import { originAllowed, readLimited } from './record-click'

// B-6.12 (LEAD-4): POST /api/quote-lead, the optional quote form's route. It is one of the few open routes (section
// 8.2) and goes live only after the owner's yes (AP-40, ZI_QUOTE_FORM=on); until then it answers 404 as if it did not
// exist. It trusts nothing:
//  - exactly the five form fields (name, country, WhatsApp, email, the consent box) and the watch the form was opened
//    from, which must be a live watch; any other field is refused, and nothing is stored without the consent box;
//  - the consent time is the server's clock, and the wording version the visitor saw is stored beside it;
//  - spam guard: posts only from the storefront (Origin, or Sec-Fetch-Site when a browser sends no Origin), only as
//    JSON (a browser asks another website's permission first, a preflight this route never grants, so another page
//    cannot send one from a visitor's browser), small bodies only. No custom header is needed: the Shopify App Proxy
//    does not promise to forward one.
//  - limits: a visitor is counted by the address the host saw (B-2.4's clientAddress, never a hop the visitor can
//    write). Every post counts against a generous limit per visitor, so a flood of junk stops early; only a request
//    about to be stored counts against the tight limit per visitor and the one for everybody together, so a visitor
//    who corrects a mistake is not locked out and junk cannot use up what everybody shares.
//  - a database failure answers 500 with a fixed message, and the log gets a fixed line: the database's own error can
//    quote the values (a name, a number, an email), so it is never passed on.

export type Quote = Lead & { watch: string }
type Parsed = { ok: true; quote: Quote } | { ok: false; error: string }

export function parseQuote(body: unknown): Parsed {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'the body must be a JSON object' }
  const { watch, ...fields } = body as Record<string, unknown>
  const parsed = parseLead(fields)
  if (!parsed.ok) return parsed
  if (!isValidHandle(watch)) return { ok: false, error: 'watch must be a handle' }
  return { ok: true, quote: { ...parsed.lead, watch } }
}

const MAX_BODY_BYTES = 2_048
const EVERYBODY = 'everybody'

const reply = (status: number, error?: string, headers: Record<string, string> = {}) =>
  new Response(error ? JSON.stringify({ error }) : null, {
    status,
    headers: { 'cache-control': 'no-store', ...(error ? { 'content-type': 'application/json' } : {}), ...headers },
  })
const tooMany = (retryAfterS: number) =>
  reply(429, 'too many quote requests; try again later', { 'retry-after': String(retryAfterS) })
const notSaved = () => reply(500, 'the quote request could not be saved; please use WhatsApp for now')

/** Stored requests: three per visitor in ten minutes, sixty for everybody together in an hour. */
export const defaultVisitorLimiter = createRateLimiter({ limit: 3, windowMs: 10 * 60_000 })
export const defaultFloodLimiter = createRateLimiter({ limit: 60, windowMs: 60 * 60_000, maxVisitors: 1 })
/** Every post, refused or not: twenty per visitor in ten minutes. */
export const defaultAttemptLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60_000 })

export async function recordQuoteLead(
  request: Request,
  {
    payload,
    enabled,
    wording,
    limiter = defaultVisitorLimiter,
    floodLimiter = defaultFloodLimiter,
    attemptLimiter = defaultAttemptLimiter,
    now = Date.now,
  }: {
    /** The database, or a way to open it: opened only after the body checks; the stored-request limits are charged
     * after the watch lookup. */
    payload: Payload | (() => Promise<Payload>)
    enabled: boolean
    wording: string
    limiter?: RateLimiter
    floodLimiter?: RateLimiter
    attemptLimiter?: RateLimiter
    now?: () => number
  },
): Promise<Response> {
  if (!enabled) return reply(404, 'not found')
  if (!originAllowed(request)) return reply(403, 'quote requests are accepted only from the storefront')

  const at = now()
  const visitor = limitKey(clientAddress(request.headers))
  const wait = Math.max(limiter.waitS(visitor, at), floodLimiter.waitS(EVERYBODY, at))
  if (wait > 0) return tooMany(wait)
  const attempt = attemptLimiter.allow(visitor, at)
  if (!attempt.allowed) return tooMany(attempt.retryAfterS)

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return reply(415, 'send the quote request as JSON')
  const text = await readLimited(request, MAX_BODY_BYTES)
  if (text === null) return reply(413, 'the quote request is too large')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return reply(400, 'the body must be JSON')
  }
  const parsed = parseQuote(body)
  if (!parsed.ok) return reply(400, parsed.error)
  const { quote } = parsed

  let db: Payload
  let watch: { id: number | string; brand?: unknown } | undefined
  try {
    db = typeof payload === 'function' ? await payload() : payload
    // Only a live watch: the form is only on live pages, and a draft's handle must not be confirmed to anyone.
    watch = (
      await db.find({
        collection: 'watches',
        where: { and: [{ handle: { equals: quote.watch } }, { status: { equals: 'active' } }] },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
    ).docs[0]
  } catch {
    console.error('quote-lead: the watches table could not be read')
    return notSaved()
  }
  if (!watch) return reply(400, 'unknown watch')
  const brand = typeof watch.brand === 'object' && watch.brand !== null ? (watch.brand as { id: unknown }).id : watch.brand

  // Looked at again first: posts in a burst may all have passed the first look, and a visitor must not lose a slot to
  // a request that is then refused for everybody. Nothing waits between this look and the two charges.
  const everybodyWaits = floodLimiter.waitS(EVERYBODY, at)
  if (everybodyWaits > 0) return tooMany(everybodyWaits)
  const mine = limiter.allow(visitor, at)
  if (!mine.allowed) return tooMany(mine.retryAfterS)
  const everybody = floodLimiter.allow(EVERYBODY, at)
  if (!everybody.allowed) return tooMany(everybody.retryAfterS)

  try {
    await db.create({
      collection: 'leads',
      overrideAccess: true,
      data: {
        type: 'quote',
        // A code of its own: ZI-{handle} is the enquiry-click code, and the sales lookup (lookup.ts) lists every
        // row with that code as a click.
        code: `ZI-QUOTE-${quote.watch}`,
        watch: watch.id as number,
        brand: brand as number | undefined,
        name: quote.name,
        country: quote.country,
        whatsapp: quote.whatsapp,
        email: quote.email,
        consentAt: new Date(at).toISOString(),
        consentWording: wording,
      },
    })
  } catch {
    console.error('quote-lead: the quote request could not be stored')
    return notSaved()
  }
  return reply(201)
}
