// The owner's brand lists live in brand-policy.json so the Python importers
// read exactly the same ones.
import policy from './brand-policy.json'

// Handles can be typed by hand, so a capital or a stray space must not get past a rule.
const isListed = (list: string[], handle: string): boolean => list.includes(handle.trim().toLowerCase())

/** R5 and R3: brands that are never imported or shown. */
export function isBlockedBrand(handle: string): boolean {
  return isListed(policy.excluded, handle) || isListed(policy.notZiBrand, handle)
}

/** Model guard: some brands can never carry the "under retail" flag. */
export function canBeUnderRetail(handle: string): boolean {
  return !isListed(policy.neverUnderRetail, handle)
}

/** R2: out of ads unless someone says otherwise. R3: some brands can never go in. */
export function resolveAdsExcluded(handle: string, requested?: boolean): boolean {
  if (isListed(policy.neverAdvertised, handle)) return true
  return requested ?? true
}
