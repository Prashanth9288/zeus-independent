// A-2.8: the rules of the daily rates, with no database and no network.
import { BASE_CURRENCY, type Rate } from '@/domain/currency'

import type { FetchedRate } from './source'

/** A stored row: the rate, and when a source (or the owner in the admin) last saved it. */
export type StoredRate = FetchedRate & { confirmedAt: Date }

/**
 * A rate is stale when nothing has confirmed it for this long. The job runs once a day, so one missed run shows within
 * the same day, with six hours of room for a late scheduler. It goes by the time of confirmation, not by the rate's
 * date, because banks publish no rate at weekends and the latest one is then still the right one.
 */
export const STALE_AFTER_HOURS = 30

/**
 * An answer older than this is not today's: the source is stuck. The longest normal gap is five days (at Easter the file
 * of Thursday is the newest one until Tuesday afternoon).
 */
export const OLDEST_FETCHED_DAYS = 5

const HOUR = 3_600_000
const day = (when: Date) => when.toISOString().slice(0, 10)

const isRealDay = (date: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const when = new Date(`${date}T12:00:00.000Z`)
  return !Number.isNaN(when.getTime()) && day(when) === date
}

/** The US dollar is not looked up: it is the currency prices are stored in, so its rate is always 1. */
const usable = ({ currency, date, perUsd }: FetchedRate): boolean =>
  /^[A-Z]{3}$/.test(currency) && currency !== BASE_CURRENCY && Number.isFinite(perUsd) && perUsd > 0 && isRealDay(date)

/**
 * The rows of a source's answer that may be stored. A date after tomorrow (UTC) is a mistake, not a rate. An old one is
 * left out too: storing it again would confirm it, and a source stuck for weeks would look fresh every day.
 */
export function usableFetched(rates: readonly FetchedRate[], now: Date): FetchedRate[] {
  const tomorrow = day(new Date(now.getTime() + 24 * HOUR))
  const oldest = day(new Date(now.getTime() - OLDEST_FETCHED_DAYS * 24 * HOUR))
  return rates.filter((rate) => usable(rate) && rate.date >= oldest && rate.date <= tomorrow)
}

/** One Rate per currency from the stored rows: the latest dated one, the US dollar first and then by code. */
export function currentRates(stored: readonly StoredRate[], now: Date): Rate[] {
  const latest = new Map<string, StoredRate>()
  for (const row of stored.filter(usable)) {
    const best = latest.get(row.currency)
    if (!best || row.date > best.date || (row.date === best.date && row.confirmedAt > best.confirmedAt)) {
      latest.set(row.currency, row)
    }
  }
  const others = [...latest.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map(({ currency, perUsd, date, confirmedAt }) => ({
      currency,
      perUsd,
      date,
      stale: now.getTime() - confirmedAt.getTime() > STALE_AFTER_HOURS * HOUR,
    }))
  return [{ currency: BASE_CURRENCY, perUsd: 1, date: day(now), stale: false }, ...others]
}
