import type { Rate } from '@/domain/currency'

// A-1.3 stand-in (contract C15, guide section 6.3): the one place the day's exchange rates are read. Only Money and
// CurrencySwitcher (A-2.9) call it; no page does. A-2.8 replaces the inside with "the latest dated rate for each
// currency and its stale flag" from the FxRates table and adds runFxFetch() to this file. The name, the (empty)
// parameters and the Rate shape never change; Phase 2 may only add optional fields.
//
// These are made-up sample rates, NOT a fetch and NOT real market rates. Every currency but US dollars is therefore
// flagged stale, so nothing that later reads the stale flag can mistake them for today's rates.
const SAMPLE_DATE = '2026-12-14'
const SAMPLE_RATES: readonly Rate[] = [
  { currency: 'USD', perUsd: 1, date: SAMPLE_DATE, stale: false },
  { currency: 'INR', perUsd: 85, date: SAMPLE_DATE, stale: true },
  { currency: 'EUR', perUsd: 0.9, date: SAMPLE_DATE, stale: true },
  { currency: 'GBP', perUsd: 0.78, date: SAMPLE_DATE, stale: true },
]

/** The latest dated rate for each currency, each with its stale flag. A new list on every call. */
export async function getRates(): Promise<Rate[]> {
  return SAMPLE_RATES.map((rate) => ({ ...rate }))
}
