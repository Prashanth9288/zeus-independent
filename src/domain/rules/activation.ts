import { isBlockedBrand } from './brand-policy'
import { isWebLink } from './web-link'

/** R11 and PRD 7.4: what a watch still lacks before it can go live. Empty means it can. */
export function missingForActivation(w: {
  title: string | null
  reference: string | null
  brandHandle: string | null
  brandExcluded?: boolean
  sourceUrl: string | null
}): string[] {
  const missing: string[] = []
  if (!w.title?.trim() && !w.reference?.trim()) missing.push('reference or name')
  if (!w.brandHandle?.trim()) missing.push('brand')
  else if (w.brandExcluded || isBlockedBrand(w.brandHandle)) missing.push('brand is excluded')
  if (!isWebLink(w.sourceUrl)) missing.push('source URL')
  return missing
}
