// A-2.6 (AP-19, AP-41): the guard in front of the Shopify Files writer. It decides, from the settings and the flags,
// which store a run may write to, or refuses with a reason. It reads no setting itself (they are passed in) and makes
// no request, so every rule is tested without a store.
//
//  - By default the writer may change the dev store only (SHOPIFY_DEV_SHOP, with SHOPIFY_DEV_WRITE_TOKEN). The live
//    store must be named all the same (SHOPIFY_SHOP), so that a dev setting that names it is refused.
//  - It may touch the live store (SHOPIFY_SHOP, with SHOPIFY_LIVE_WRITE_TOKEN) only with the explicit --live flag AND a
//    brand that has its own entry in the allow-list (live-allow-list.ts: one entry per owner yes, never a wildcard).
//  - Without --apply a run is a dry run: it is guarded the same way but is handed no token, so it cannot upload.
//  - A refusal never repeats a token or a typed setting, so it can go in a log.
import { isValidHandle } from '../../domain/rules/handle'
import { LIVE_BRAND_ALLOW_LIST } from './live-allow-list'

export type WriteRefusalCode =
  | 'bad-brand'
  | 'dev-shop-missing'
  | 'bad-dev-shop'
  | 'dev-is-live'
  | 'live-not-allowed'
  | 'bad-allow-list'
  | 'live-shop-missing'
  | 'bad-live-shop'
  | 'token-missing'

export class WriteRefused extends Error {
  readonly code: WriteRefusalCode
  constructor(code: WriteRefusalCode, message: string) {
    super(message)
    this.name = 'WriteRefused'
    this.code = code
  }
}

/** Where a run may write, and with which token (none in a dry run). */
export type WriteTarget = { mode: 'dev' | 'live'; shop: string; token: string | null; apply: boolean }

export type WriteRequest = { brand: string; live: boolean; apply: boolean }
export type WriteEnv = Record<string, string | undefined>

// Exactly <name>.myshopify.com, lower case: the same shape the Python reader accepts for SHOPIFY_SHOP.
const SHOP = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/

const given = (value: string | undefined): value is string => value !== undefined && value.trim() !== ''

export function resolveWriteTarget(
  request: WriteRequest,
  env: WriteEnv,
  allowList: readonly string[] = LIVE_BRAND_ALLOW_LIST,
): WriteTarget {
  if (!isValidHandle(request.brand)) {
    throw new WriteRefused('bad-brand', 'The brand must be a plain handle: lower-case letters, digits, "-" and "_".')
  }

  const devShop = env.SHOPIFY_DEV_SHOP
  if (!given(devShop)) {
    throw new WriteRefused('dev-shop-missing', 'SHOPIFY_DEV_SHOP is not set: the writer needs the dev store to write to.')
  }
  if (!SHOP.test(devShop)) {
    throw new WriteRefused('bad-dev-shop', 'SHOPIFY_DEV_SHOP must be exactly <name>.myshopify.com (lower-case letters, digits and hyphens).')
  }
  const liveShop = env.SHOPIFY_SHOP
  // Checked on a dev run too. Without the live name, or with one written another way (https://, a capital letter), the
  // two names could not be compared, and the check below would pass although both are the same shop.
  if (!given(liveShop)) {
    throw new WriteRefused('live-shop-missing', 'SHOPIFY_SHOP is not set: the writer does not know which store is the live one.')
  }
  if (!SHOP.test(liveShop)) {
    throw new WriteRefused('bad-live-shop', 'SHOPIFY_SHOP must be exactly <name>.myshopify.com (lower-case letters, digits and hyphens).')
  }
  if (liveShop === devShop) {
    throw new WriteRefused(
      'dev-is-live',
      'SHOPIFY_DEV_SHOP names the same store as SHOPIFY_SHOP (the live store). The dev-store setting must be the dev store.',
    )
  }

  if (!request.live) {
    const token = env.SHOPIFY_DEV_WRITE_TOKEN
    if (request.apply && !given(token)) {
      throw new WriteRefused('token-missing', 'SHOPIFY_DEV_WRITE_TOKEN is not set: the writer cannot upload to the dev store without it.')
    }
    return { mode: 'dev', shop: devShop, token: request.apply ? (token as string).trim() : null, apply: request.apply }
  }

  // --live: the brand must have its own entry (an exact match), and the list must hold only plain handles.
  if (!allowList.includes(request.brand)) {
    throw new WriteRefused(
      'live-not-allowed',
      'This brand is not on the live allow-list (src/server/photos/live-allow-list.ts), so it cannot be written to the live store.',
    )
  }
  if (!allowList.every((entry) => isValidHandle(entry))) {
    throw new WriteRefused('bad-allow-list', 'The live allow-list holds something that is not a plain brand handle. A wildcard is never allowed.')
  }
  const liveToken = env.SHOPIFY_LIVE_WRITE_TOKEN
  if (request.apply && !given(liveToken)) {
    throw new WriteRefused('token-missing', 'SHOPIFY_LIVE_WRITE_TOKEN is not set: the live token is entered only for a live run the owner has approved.')
  }
  return { mode: 'live', shop: liveShop, token: request.apply ? (liveToken as string).trim() : null, apply: request.apply }
}
