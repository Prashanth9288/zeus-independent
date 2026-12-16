import { isBlockedBrand } from './brand-policy'
import { isWebLink } from './web-link'

/** Contract C5: the hold Person A's loader (A-1.10) writes when a description quotes a price nobody has checked. */
export const PRICE_QUOTE_HOLD = 'description quotes a price not yet checked'

/**
 * R11 and PRD 7.4: what a watch still lacks before it can go live. Empty means it can.
 * D11: a brand status that is given and is not active holds the watch. D7: so does each hold reason.
 */
export function missingForActivation(w: {
  title: string | null
  reference: string | null
  brandHandle: string | null
  brandExcluded?: boolean
  brandStatus?: 'draft' | 'active' | 'archived'
  sourceUrl: string | null
  holds?: string[] | null
}): string[] {
  const missing: string[] = []
  if (!w.title?.trim() && !w.reference?.trim()) missing.push('reference or name')
  if (!w.brandHandle?.trim()) missing.push('brand')
  else if (w.brandExcluded || isBlockedBrand(w.brandHandle)) missing.push('brand is excluded')
  if (w.brandStatus !== undefined && w.brandStatus !== 'active') missing.push('brand is not active')
  if (!isWebLink(w.sourceUrl)) missing.push('source URL')
  // A hold with no words is still a hold: someone meant to stop this watch going live.
  for (const hold of w.holds ?? []) missing.push(hold?.trim() || 'held without a reason')
  return missing
}
