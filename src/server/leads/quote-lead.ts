import type { Payload } from 'payload'

import { isValidHandle } from '../../domain/rules/handle'
import { type Lead, parseLead } from './customers'
import { createRateLimiter, type RateLimiter } from './rate-limit'
import { originAllowed, readLimited, visitorKey } from './record-click'

// B-6.12 (LEAD-4): POST /api/quote-lead, the optional quote form's route. It is one of the few open routes (section
// 8.2) and goes live only after the owner's yes (AP-40, ZI_QUOTE_FORM=on); until then it answers 404 as if it did not
// exist. It trusts nothing:
//  - exactly the five form fields (name, country, WhatsApp, email, the consent box) and the watch the form was opened
//    from; any other field is refused, and nothing is stored without the consent box;
//  - the consent time is the server's clock, and the wording version the visitor saw is stored beside it;
//  - spam guard: posts only from the storefront (Origin, or Sec-Fetch-Site when a browser sends no Origin), only as
//    JSON (a browser asks another website's permission first, a preflight this route never grants, so another page
//    cannot send one from a visitor's browser), small bodies only, a limit per visitor and one for everybody
//    together, so a flood from many addresses cannot fill the table either. No custom header is needed: the Shopify
//    App Proxy does not promise to forward one.

export type Quote = Lead & { watch: string }
type Parsed = { ok: true; quote: Quote } | { ok: false; error: string }

export function parseQuote(body: unknown): Parsed {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'the body must be a JSON object' }
  const { watch, ...fields } = body as Record<string, unknown>
  const parsed = parseLead(fields)
  if (!parsed.ok) return parsed
  if (!isValidHandle(watch)) return { ok: false, error: 'watch must be a handle' }
  return { ok: true, quote: { ...parsed.lead, watch: watch as string } }
}

const MAX_BODY_BYTES = 2_048

const reply = (status: number, error?: string, headers: Record<string, string> = {}) =>
  new Response(error ? JSON.stringify({ error }) : null, {
    status,
    headers: { 'cache-control': 'no-store', ...(error ? { 'content-type': 'application/json' } : {}), ...headers },
  })

/** Three requests per visitor in ten minutes, and sixty for everybody together in an hour. */
export const defaultVisitorLimiter = createRateLimiter({ limit: 3, windowMs: 10 * 60_000 })
export const defaultFloodLimiter = createRateLimiter({ limit: 60, windowMs: 60 * 60_000, maxVisitors: 1 })

export async function recordQuoteLead(
  request: Request,
  {
    payload,
    enabled,
    wording,
    limiter = defaultVisitorLimiter,
    floodLimiter = defaultFloodLimiter,
    now = Date.now,
  }: {
    /** The database, or a way to open it: it is opened only for a request that passed every other check. */
    payload: Payload | (() => Promise<Payload>)
    enabled: boolean
    wording: string
    limiter?: RateLimiter
    floodLimiter?: RateLimiter
    now?: () => number
  },
): Promise<Response> {
  if (!enabled) return reply(404, 'not found')
  if (!originAllowed(request)) return reply(403, 'quote requests are accepted only from the storefront')

  const at = now()
  const verdict = limiter.allow(visitorKey(request), at)
  if (!verdict.allowed)
    return reply(429, 'too many quote requests; try again later', { 'retry-after': String(verdict.retryAfterS) })
  const everybody = floodLimiter.allow('everybody', at)
  if (!everybody.allowed)
    return reply(429, 'too many quote requests; try again later', { 'retry-after': String(everybody.retryAfterS) })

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

  const db = typeof payload === 'function' ? await payload() : payload
  const watch = (
    await db.find({ collection: 'watches', where: { handle: { equals: quote.watch } }, limit: 1, depth: 0, overrideAccess: true })
  ).docs[0]
  if (!watch) return reply(400, 'unknown watch')
  const brand = typeof watch.brand === 'object' && watch.brand !== null ? watch.brand.id : watch.brand

  await db.create({
    collection: 'leads',
    overrideAccess: true,
    data: {
      type: 'quote',
      code: `ZI-${quote.watch}`,
      watch: watch.id,
      brand,
      name: quote.name,
      country: quote.country,
      whatsapp: quote.whatsapp,
      email: quote.email,
      consentAt: new Date(at).toISOString(),
      consentWording: wording,
    },
  })
  return reply(201)
}
