// Lower case, digits, "-" and "_". Three live handles use "_" or end in "-",
// and they are in WhatsApp codes and addresses, so they must stay as they are.
const HANDLE = /^[a-z0-9][a-z0-9_-]*$/

// Anything that is not text is refused: RegExp.test would turn a missing value into the valid handle "undefined".
export function isValidHandle(handle: unknown): handle is string {
  return typeof handle === 'string' && HANDLE.test(handle)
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
