export { MODEL_SCOPE_LABEL } from '@/features/legal'
import type { MarketBasis } from '@/server/queries'

import { en } from './strings/en'

// B-2.6: the watch page's own words. The approved sentences (the model label, the retail-price label, the disclaimer)
// live in src/features/legal/wording.ts (B-2.8). B-6.11: the plain labels of the page are in ./strings, one file per
// language; these two are the English ones, for Person A's brand cards, which use the same words.

/** The basis of an estimate, in words. */
export const BASIS_WORDS: Record<MarketBasis, string> = en.basis

/** The market chip: where the market sits against the retail price. */
export const POSITION_WORDS = en.position

/** A calendar day (YYYY-MM-DD, or a stored date-time) as "2 December 2026", read in UTC so it never shifts a day. */
export function formatDay(value: string): string | null {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0]
  if (!day) return null
  const date = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
}

/**
 * B-6.11: the same day in a language's own month names (its strings file), "2 décembre 2026". Browser blocks use this
 * rather than Intl, so the server and every browser write the same words (no hydration mismatch between ICU versions).
 */
export function dayInWords(value: string, months: readonly string[]): string | null {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0]
  if (!day) return null
  const date = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}
