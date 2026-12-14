import { isWebLink } from './web-link'

const ONE_DAY_MS = 24 * 60 * 60 * 1000

/**
 * R6 and D3: an estimate is saved only with an amount, a source link and a date. Returns what is wrong.
 * Values arrive from forms, the API and importers, so a missing or wrong-shaped value is reported, never a crash.
 */
export function checkEstimate(
  e: { lowUsd: number | null; highUsd: number | null; date: string | null; sources: string[] },
  now: Date = new Date(),
): string[] {
  const problems: string[] = []
  const sources: unknown[] = Array.isArray(e.sources) ? e.sources : []
  if (!sources.some((source) => isWebLink(source as string))) problems.push('estimate needs a source link')

  const day = calendarDay(e.date)
  if (day === null) problems.push('estimate needs a date')
  else if (isAfterToday(day, now)) problems.push('estimate date is in the future')

  // A missing end (null or undefined) is fine: one end of a range is enough.
  const amounts = [e.lowUsd, e.highUsd].filter((amount) => amount != null)
  if (amounts.length === 0) {
    problems.push('estimate needs an amount')
  } else if (!amounts.every((amount) => Number.isFinite(amount) && amount > 0)) {
    problems.push('estimate amounts must be above zero')
  } else if (e.lowUsd != null && e.highUsd != null && e.lowUsd > e.highUsd) {
    problems.push('estimate low is above high')
  }
  return problems
}

/** A day of slack: India is ahead of UTC, so today there can be tomorrow here. */
export function isAfterToday(day: number, now: Date): boolean {
  return day > now.getTime() + ONE_DAY_MS
}

/**
 * Midnight UTC of a date such as "2026-12-02", with or without a time, or of a date object.
 * Null when it is not a real date, such as 30 February, or not a date at all.
 */
export function calendarDay(value: unknown): number | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
  }
  if (typeof value !== 'string') return null
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(T.*)?$/)
  if (!match || Number.isNaN(Date.parse(value))) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null
}
