import { canBeUnderRetail, isUnderRetailWordingPending } from './brand-policy'
import { calendarDay, isAfterToday } from './estimate'
import { isWebLink } from './web-link'

/** D7 and AP-7: what proves a brand's "Under retail" badge. Evidence for a claim, never a selling price. */
export type RetailerEvidence = {
  retailerName?: string | null
  url?: string | null
  checkedOn?: string | null
  verified?: boolean | null
}

/** D7 and AP-7: what proves "x% below MRP" on one watch. Evidence for a claim, never a selling price. */
export type PercentClaim = {
  percent?: number | null
  reference?: string | null
  mrp?: number | null
  comparedPrice?: number | null
  currency?: string | null
  mrpUrl?: string | null
  comparedUrl?: string | null
  checkedOn?: string | null
  verified?: boolean | null
}

const NEVER = 'under retail is never allowed on this brand'
const WORDING_PENDING = 'under retail wording for this brand is not decided yet'

// The two prices give the percentage when (mrp - comparedPrice) / mrp * 100 is within this of it.
const PERCENT_TOLERANCE = 1

const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim() !== ''
const isHttpsLink = (value: unknown): boolean =>
  typeof value === 'string' && /^https:\/\//i.test(value) && isWebLink(value)
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** The brand rules come first: no proof can switch a badge or a percentage on for these brands. */
function brandProblem(brandHandle: string, country: string | null): string | null {
  if (!canBeUnderRetail(brandHandle)) return NEVER
  if (isUnderRetailWordingPending(brandHandle, country)) return WORDING_PENDING
  return null
}

function dateProblem(checkedOn: unknown, now: Date, subject: string): string | null {
  const day = calendarDay(checkedOn)
  if (day === null) return `${subject} needs the date it was checked`
  if (isAfterToday(day, now)) return `${subject} date is in the future`
  return null
}

/**
 * AP-7: a badge needs the retailer name, an https link to the retailer page, the date it was checked
 * (not in the future) and the owner's tick. Never on the brands in neverUnderRetail, and not on Indian
 * brands or brands sold in India outside Ethos until the owner words it. Empty means the badge may go on.
 * The brand's country is required (null when it has none), so no caller can forget the Indian-brand check.
 */
export function badgeProblems(
  brandHandle: string,
  evidence: RetailerEvidence | null | undefined,
  now: Date = new Date(),
  brand: { country: string | null },
): string[] {
  const refused = brandProblem(brandHandle, brand.country)
  if (refused) return [refused]
  const e = evidence ?? {}
  const problems: string[] = []
  if (!hasText(e.retailerName)) problems.push('retailer evidence needs the retailer name')
  if (!isHttpsLink(e.url)) problems.push('retailer evidence needs an https link to the retailer page')
  const date = dateProblem(e.checkedOn, now, 'retailer evidence')
  if (date) problems.push(date)
  if (e.verified !== true) problems.push('retailer evidence is not verified')
  return problems
}

/**
 * AP-7: a percentage needs the brand's own verified badge, and price evidence for this watch's exact
 * reference: the MRP and the compared price in one currency, an https link for each, the date checked,
 * the owner's tick, and two prices that give the percentage. Empty means the percentage may go on.
 * brandCountry is required (null when the brand has none), as for badgeProblems.
 */
export function percentClaimProblems(
  i: {
    brandHandle: string
    brandUnderRetail: boolean
    watchReference: string | null
    claim: PercentClaim
    brandCountry: string | null
  },
  now: Date = new Date(),
): string[] {
  const refused = brandProblem(i.brandHandle, i.brandCountry)
  if (refused) return [refused]
  const c = i.claim ?? {}
  const problems: string[] = []
  if (i.brandUnderRetail !== true) problems.push('the brand has no verified under retail badge')

  const watchReference = typeof i.watchReference === 'string' ? i.watchReference.trim() : ''
  const claimReference = typeof c.reference === 'string' ? c.reference.trim() : ''
  if (!watchReference) problems.push('the watch has no reference')
  if (!claimReference) problems.push('the price evidence needs the exact reference')
  else if (watchReference && claimReference !== watchReference) problems.push('the price evidence is for another reference')

  const percent = isAmount(c.percent) && c.percent < 100 ? c.percent : null
  if (percent === null) problems.push('the claim needs a percentage between 0 and 100')
  if (!isAmount(c.mrp)) problems.push('the price evidence needs the MRP')
  if (!isAmount(c.comparedPrice)) problems.push('the price evidence needs the compared price')
  if (percent !== null && isAmount(c.mrp) && isAmount(c.comparedPrice)) {
    const given = ((c.mrp - c.comparedPrice) / c.mrp) * 100
    if (Math.abs(given - percent) > PERCENT_TOLERANCE) problems.push('the two prices do not give that percentage')
  }
  if (!hasText(c.currency)) problems.push('the price evidence needs the currency of both prices')

  if (!isHttpsLink(c.mrpUrl)) problems.push('the MRP needs an https link to its page')
  if (!isHttpsLink(c.comparedUrl)) problems.push('the compared price needs an https link to its page')
  const date = dateProblem(c.checkedOn, now, 'the price evidence')
  if (date) problems.push(date)
  if (c.verified !== true) problems.push('price evidence is not verified')
  return problems
}
