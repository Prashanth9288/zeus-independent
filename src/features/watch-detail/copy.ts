import type { MarketBasis } from '@/server/queries'

// B-2.6: the watch page's own words. B-2.8 moves the approved wording into src/features/legal/wording.ts; until then
// the estimate labels live here, in one place.

/** Added to the estimate line when the market note covers the whole model, not only this reference. */
export const MODEL_SCOPE_LABEL = 'for this model in all versions'

/** The basis of an estimate, in words. */
export const BASIS_WORDS: Record<MarketBasis, string> = {
  brand_list_price: 'brand list price',
  auction_results: 'auction results',
  dealer_listings: 'dealer listings',
  mixed: 'mixed',
}

/** The market chip: where the market sits against the retail price. */
export const POSITION_WORDS = {
  above: 'Market above retail',
  around: 'Market around retail',
  below: 'Market below retail',
} as const

/** A calendar day (YYYY-MM-DD, or a stored date-time) as "2 December 2026", read in UTC so it never shifts a day. */
export function formatDay(value: string): string | null {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0]
  if (!day) return null
  const date = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
}
