// A-1.3 stand-in (contract C15): pure currency pieces, with no React, Next.js or Payload (the domain layer rule).
// Prices are stored in US dollars only (PRD PUB-8). A-2.9 adds the conversion and the other currencies' formatting
// here; the names below never change, Phase 2 only adds.

/** The one currency prices are stored in. */
export const BASE_CURRENCY = 'USD'

/**
 * One day's rate for one currency, as getRates() (src/server/fx/) returns it.
 * perUsd: how many units of this currency one US dollar buys. date: the day the rate was published (YYYY-MM-DD),
 * never missing: an undated rate is never shown. stale: true when the source could not be reached today and this is
 * the last dated rate that was kept.
 */
export type Rate = { currency: string; perUsd: number; date: string; stale: boolean }

// Whole dollars: estimates are shown without cents. 'code' writes USD, not a bare dollar sign, because the sign
// alone is read as local dollars in some countries.
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: BASE_CURRENCY,
  currencyDisplay: 'code',
  maximumFractionDigits: 0,
})

/** "USD 12,345": a US dollar amount for display. Callers pass a finite number (Money checks before it calls). */
export function formatUsd(amount: number): string {
  return usd.format(amount)
}
