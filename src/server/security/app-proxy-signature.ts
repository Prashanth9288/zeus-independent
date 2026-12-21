import { createHmac, timingSafeEqual } from 'node:crypto'

// B-2.4: checks the signature Shopify adds to every App Proxy request (store.com/apps/zi/... forwarded to us), step by
// step as Shopify's guide "Authenticate app proxies" lays it out. Pure and synchronous: no network, no database, so a
// refusal costs microseconds, well inside the ten-second budget. src/proxy.ts enforces it; Person A's live App Proxy
// (A-3.2) only proves it on a live request.
export type AppProxySecrets = { current?: string; previous?: string }
export type AppProxyVerdict =
  | { ok: true; shop: string; secret: 'current' | 'previous' }
  | { ok: false; status: 401 | 500; reason: string }

/** Shopify's limit: a timestamp more than 90 seconds from now is a replay or a wrong clock. */
export const MAX_CLOCK_SKEW_S = 90
const SHOPIFY_PARAMS = ['logged_in_customer_id', 'path_prefix', 'shop', 'timestamp'] as const
const SHOP_DOMAIN = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/
const SHOP_DOMAIN_AT_START = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com/

const refuse = (reason: string, status: 401 | 500 = 401): AppProxyVerdict => ({ ok: false, status, reason })

// Split on & and the first =, decode each part once with + as a space, keep repeats in arrival order.
function parseRawQuery(raw: string): Map<string, string[]> | undefined {
  const params = new Map<string, string[]>()
  for (const pair of raw.replace(/^\?/, '').split('&')) {
    if (pair === '') continue
    const at = pair.indexOf('=')
    const [rawKey, rawValue] = at === -1 ? [pair, ''] : [pair.slice(0, at), pair.slice(at + 1)]
    let key: string
    let value: string
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
      value = decodeURIComponent(rawValue.replace(/\+/g, ' '))
    } catch {
      return undefined // a malformed % escape or invalid UTF-8
    }
    params.set(key, [...(params.get(key) ?? []), value])
  }
  return params
}

// UTF-8 byte order, a prefix before any longer entry (Buffer.compare does exactly that).
const byteOrder = (a: string, b: string) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

// Shopify's ambiguity rule: the signed string has no separators, so another parameter could imitate one of the four
// Shopify names. A missing name may not appear at all; the present ones must match in sorted order exactly one way.
function unambiguous(message: string, params: Map<string, string[]>): boolean {
  if (SHOPIFY_PARAMS.some((name) => !params.has(name) && message.includes(`${name}=`))) return false
  const present = SHOPIFY_PARAMS.filter((name) => params.has(name))
  if (present.length === 0) return true
  const onlyValidShops = SHOP_DOMAIN.test(params.get('shop')?.[0] ?? '')
  const ways = [1, ...present.map(() => 0)]
  for (let pos = 0; pos < message.length; pos++) {
    for (let i = 0; i < present.length; i++) {
      const name = present[i]
      if (!message.startsWith(`${name}=`, pos)) continue
      if (name === 'shop' && onlyValidShops && !SHOP_DOMAIN_AT_START.test(message.slice(pos + 'shop='.length))) continue
      ways[i + 1] = Math.min(ways[i + 1] + ways[i], 2)
    }
  }
  return ways[present.length] === 1
}

function sameText(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(actual, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Checks one forwarded request. `rawQuery` is the query string exactly as it arrived (with or without the leading ?);
 * `nowS` is the current Unix time in seconds. A missing secret is a setup fault (500); every failed check is 401.
 */
export function verifyAppProxySignature(rawQuery: string, secrets: AppProxySecrets, nowS: number): AppProxyVerdict {
  const keys = [secrets.current, secrets.previous].filter((s): s is string => typeof s === 'string' && s !== '')
  if (!secrets.current) return refuse('no App Proxy secret is set', 500)

  const params = parseRawQuery(rawQuery)
  if (!params) return refuse('the query string is not valid')
  for (const name of SHOPIFY_PARAMS) {
    if ((params.get(name)?.length ?? 0) > 1) return refuse(`${name} appears more than once`)
  }
  const timestamp = params.get('timestamp')?.[0]
  if (!timestamp || !/^[0-9]+$/.test(timestamp)) return refuse('timestamp is missing or not a number')
  if (Math.abs(nowS - Number(timestamp)) > MAX_CLOCK_SKEW_S) return refuse('timestamp is too old or in the future')
  const signatures = params.get('signature')
  if (!signatures || signatures.length !== 1) return refuse('signature is missing or repeated')

  const message = [...params]
    .filter(([key]) => key !== 'signature')
    .map(([key, values]) => `${key}=${values.join(',')}`)
    .sort(byteOrder)
    .join('')
  if (!unambiguous(message, params)) return refuse('the signed parameters are ambiguous')

  const matched = keys.findIndex((key) => sameText(createHmac('sha256', key).update(message, 'utf8').digest('hex'), signatures[0]))
  if (matched === -1) return refuse('signature does not match')

  const shop = params.get('shop')?.[0] ?? ''
  if (!SHOP_DOMAIN.test(shop)) return refuse('shop is not a .myshopify.com name')
  return { ok: true, shop, secret: matched === 0 && keys[0] === secrets.current ? 'current' : 'previous' }
}
