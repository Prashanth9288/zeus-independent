// The owner's brand lists live in brand-policy.json so the Python importers
// read exactly the same ones.
import policy from './brand-policy.json'

// Handles can be typed by hand, so a capital or a stray space must not get past a rule.
const isListed = (list: string[], handle: string): boolean => list.includes(handle.trim().toLowerCase())

/**
 * AP-7: brands sold in India outside Ethos. They get no "Under retail" wording until the owner words it.
 * Kept here, not in brand-policy.json, because contract C3 lets B-1.2 add only noStockLink to that file.
 */
const UNDER_RETAIL_WORDING_PENDING = ['chopard', 'franck-muller']

/** R5 and R3: brands that are never imported or shown. */
export function isBlockedBrand(handle: string): boolean {
  return isListed(policy.excluded, handle) || isListed(policy.notZiBrand, handle)
}

/** Model guard and AP-7: some brands can never carry the "under retail" flag. */
export function canBeUnderRetail(handle: string): boolean {
  return !isListed(policy.neverUnderRetail, handle)
}

/**
 * AP-7: no "Under retail" wording for Indian brands, or for brands sold in India outside Ethos,
 * until the owner words it. An Indian brand is one whose country is India.
 */
export function isUnderRetailWordingPending(handle: string, country?: string | null): boolean {
  const fromIndia = ['india', 'in'].includes(country?.trim().toLowerCase() ?? '')
  return fromIndia || isListed(UNDER_RETAIL_WORDING_PENDING, handle)
}

/** R2: out of ads unless someone says otherwise. R3: some brands can never go in. */
export function resolveAdsExcluded(handle: string, requested?: boolean): boolean {
  if (isListed(policy.neverAdvertised, handle)) return true
  return requested ?? true
}

/** R3: Patek Philippe and Audemars Piguet never link to a stock collection. */
export function mayHaveStockLink(handle: string): boolean {
  return !isListed(policy.noStockLink, handle)
}

/** R3: a rule is keyed on this handle, so a rename would slip past the rule. Such a brand is never renamed. */
export function isPolicyHandle(handle: string): boolean {
  return Object.values(policy).some((list) => isListed(list, handle)) || isListed(UNDER_RETAIL_WORDING_PENDING, handle)
}
