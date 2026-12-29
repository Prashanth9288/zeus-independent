import type { Payload } from 'payload'

import { OFFERED_CURRENCIES } from '../../domain/currency'
import { isValidHandle } from '../../domain/rules/handle'
import { clientAddress, limitKey } from '../security/client-address'
import { createRateLimiter, type RateLimiter } from './rate-limit'

// B-2.2 (LEAD-1, AP-16): the public endpoint that stores every Enquire, Quote and Sell click in the leads table. It is
// one of the few open routes (section 8.2), so it trusts nothing: it accepts exactly the click fields below, works
// out the enquiry code itself, takes the visitor's country from the host's request header (never from the browser),
// limits each visitor, and never stores a name, a phone number, any contact detail or the visitor's address.

export type Click = {
  type: 'enquiry' | 'sell'
  code: string
  watch?: string
  brand?: string
  page?: string
  currency?: string
  utmSource?: string
}

const FIELDS = new Set(['type', 'code', 'watch', 'brand', 'page', 'currency', 'utmSource'])
const MAX_BODY_BYTES = 2_048
const PAGE = /^\/[\w\-./~%]{0,299}$/
const UTM = /^[\w.\-]{1,100}$/
const COUNTRY = /^[A-Z]{2}$/

type Parsed = { ok: true; click: Click } | { ok: false; error: string }
const refuse = (error: string): Parsed => ({ ok: false, error })

export function parseClick(body: unknown): Parsed {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return refuse('the body must be a JSON object')
  const input = body as Record<string, unknown>
  const extra = Object.keys(input).filter((key) => !FIELDS.has(key))
  if (extra.length > 0) return refuse(`field not accepted: ${extra.join(', ')}`)

  const { type, watch, brand, page, currency, utmSource, code } = input
  if (type !== 'enquiry' && type !== 'sell') return refuse('type must be enquiry or sell')
  if (watch !== undefined && !isValidHandle(watch)) return refuse('watch must be a handle')
  if (brand !== undefined && !isValidHandle(brand)) return refuse('brand must be a handle')
  if (type === 'enquiry' && watch === undefined) return refuse('an enquiry needs its watch')
  if (page !== undefined && (typeof page !== 'string' || !PAGE.test(page)))
    return refuse('page must be a path on this site')
  if (currency !== undefined && (typeof currency !== 'string' || !OFFERED_CURRENCIES.includes(currency)))
    return refuse('currency must be one this site offers')
  if (utmSource !== undefined && typeof utmSource !== 'string')
    return refuse('utmSource must be text')

  const derived =
    type === 'enquiry' ? `ZI-${watch}` : watch === undefined ? 'ZI-SELL' : `ZI-SELL-${watch}`
  if (code !== undefined && code !== derived) return refuse('code does not match the click')

  const click: Click = { type, code: derived }
  if (watch !== undefined) click.watch = watch as string
  if (brand !== undefined) click.brand = brand as string
  if (page !== undefined) click.page = page as string
  if (currency !== undefined) click.currency = currency as string
  // A campaign tag we cannot store is left out, never a reason to lose the click.
  if (typeof utmSource === 'string' && UTM.test(utmSource)) click.utmSource = utmSource
  return { ok: true, click }
}

const reply = (status: number, error?: string, headers: Record<string, string> = {}) =>
  new Response(error ? JSON.stringify({ error }) : null, {
    status,
    headers: {
      'cache-control': 'no-store',
      ...(error ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
  })

// Who is counting against the flood limit: B-2.4's rule (src/server/security/client-address.ts), the host's own
// x-real-ip, else the LAST x-forwarded-for hop; the hops to its left were written by the caller and are never used
// (B-1.16). It is only counted, never stored; it is cut short so a forged header cannot fill memory, and an IPv6
// address counts by its /64 network (one connection usually owns one). Open (B-2.2 evidence, B-1.16 pregate): a click
// sent through the Shopify App Proxy reaches the host from Shopify's servers, so those clicks may share Shopify's
// address here; which header carries the visitor needs one real proxied request before go-live.
export function visitorKey(request: Request): string {
  return limitKey(clientAddress(request.headers).slice(0, 64))
}

// The storefront pages run on zeuskicks.com (Shopify App Proxy, /apps/zi/...) and on the app's own address. A click
// posted from any other website is refused, so a third-party page cannot fill the leads table through its visitors.
export const STOREFRONT_ORIGINS = ['https://zeuskicks.com', 'https://www.zeuskicks.com'] as const

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (origin !== null)
    return (
      origin === new URL(request.url).origin ||
      (STOREFRONT_ORIGINS as readonly string[]).includes(origin)
    )
  return request.headers.get('sec-fetch-site') !== 'cross-site'
}

// Reads at most `limit` bytes; a longer body (sent with or without a length) is refused without reading the rest.
// Also used by the quote form's route (B-6.12).
export async function readLimited(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? '0') > limit) return null
  if (request.body === null) return ''
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.byteLength
  }
  return new TextDecoder().decode(bytes)
}

export const defaultLimiter = createRateLimiter({ limit: 10, windowMs: 60_000 })

export async function recordClick(
  request: Request,
  {
    payload,
    limiter = defaultLimiter,
    now = Date.now,
  }: { payload: Payload; limiter?: RateLimiter; now?: () => number },
): Promise<Response> {
  if (!originAllowed(request)) return reply(403, 'clicks are accepted only from the storefront')
  const verdict = limiter.allow(visitorKey(request), now())
  if (!verdict.allowed)
    return reply(429, 'too many clicks; try again shortly', {
      'retry-after': String(verdict.retryAfterS),
    })

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json' && type !== 'text/plain')
    return reply(415, 'send the click as JSON')
  const text = await readLimited(request, MAX_BODY_BYTES)
  if (text === null) return reply(413, 'the click is too large')

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return reply(400, 'the body must be JSON')
  }
  const parsed = parseClick(body)
  if (!parsed.ok) return reply(400, parsed.error)
  const { click } = parsed

  const watch = click.watch
    ? (
        await payload.find({
          collection: 'watches',
          // Only a live watch or brand (B-1.16 finding 4): the handle of a draft or archived one answers exactly like
          // a handle that does not exist, so this open route never confirms it to anyone. The quote form does the same.
          where: { and: [{ handle: { equals: click.watch } }, { status: { equals: 'active' } }] },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
      ).docs[0]
    : undefined
  if (click.watch && !watch) return reply(400, 'unknown watch')
  const brandOfWatch = watch
    ? typeof watch.brand === 'object'
      ? watch.brand.id
      : watch.brand
    : undefined
  const brand = click.brand
    ? (
        await payload.find({
          collection: 'brands',
          where: { and: [{ handle: { equals: click.brand } }, { status: { equals: 'active' } }] },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
      ).docs[0]
    : undefined
  if (click.brand && !brand) return reply(400, 'unknown brand')
  if (brand && brandOfWatch !== undefined && brand.id !== brandOfWatch)
    return reply(400, 'the brand does not match the watch')

  const country = request.headers.get('x-vercel-ip-country')?.trim() ?? ''
  await payload.create({
    collection: 'leads',
    overrideAccess: true,
    data: {
      type: click.type,
      code: click.code,
      watch: watch?.id,
      brand: brand?.id ?? brandOfWatch,
      page: click.page,
      country: COUNTRY.test(country) ? country : undefined,
      currency: click.currency,
      utmSource: click.utmSource,
    },
  })
  return reply(204)
}
