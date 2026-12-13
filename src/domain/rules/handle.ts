// Lower case, digits, "-" and "_". Three live handles use "_" or end in "-",
// and they are in WhatsApp codes and addresses, so they must stay as they are.
const HANDLE = /^[a-z0-9][a-z0-9_-]*$/

// Anything that is not text is refused: RegExp.test would turn a missing value into the valid handle "undefined".
export function isValidHandle(handle: unknown): handle is string {
  return typeof handle === 'string' && HANDLE.test(handle)
}

/** Whether a record was live, hidden or not known on Shopify when it was copied (contract C4). */
export type ShopifyVisibility = 'live' | 'hidden' | 'unknown'

/**
 * D11: a handle is locked once the record has been active here, or when it was live, or may have been
 * live, on Shopify, because people and search engines may already know the address.
 */
export function isHandleLocked(r: { everActive?: boolean | null; shopifyVisibility?: ShopifyVisibility | null }): boolean {
  return r.everActive === true || r.shopifyVisibility === 'live' || r.shopifyVisibility === 'unknown'
}

/** A handle that has been live never changes, unless the owner renames it, which keeps a redirect. */
export function planHandleChange(i: { from: string; to: string; everActive: boolean; isOwner: boolean }): {
  allowed: boolean
  redirect: { from: string; to: string } | null
} {
  if (!i.everActive) return { allowed: true, redirect: null }
  if (!i.isOwner) return { allowed: false, redirect: null }
  return { allowed: true, redirect: { from: i.from, to: i.to } }
}
