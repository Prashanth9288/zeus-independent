// A-2.8 (contract C15, guide section 6.3): the one place the day's exchange rates are fetched and read. Only Money and
// CurrencySwitcher (A-2.9) call getRates(); no page does. runFxFetch() is run by hand with scripts/fx-fetch.ts until
// B-3.3's scheduler route calls it.
import type { Rate } from '@/domain/currency'

import { currentRates, usableFetched } from './rates'
import { approvedSource, type FetchedRate, type FxSource } from './source'
import { type FxStore, payloadStore } from './store'

/** The latest dated rate for each currency, each with its stale flag. A new list on every call. */
export async function getRates(): Promise<Rate[]> {
  return currentRates(await payloadStore.read(), new Date())
}

/**
 * Fetches the day's rates, stores the dated rows and returns the latest rate of every currency. A rate this run did
 * not confirm comes back flagged stale: when the source cannot be read, the last dated rates are kept and shown so.
 * A failure of the database is not caught.
 */
export async function runFxFetch(options: { source?: FxSource | null; store?: FxStore; now?: Date } = {}): Promise<Rate[]> {
  const { source = approvedSource(), store = payloadStore, now = new Date() } = options
  if (!source) throw new Error('No exchange-rate source is approved yet (AP-21): nothing was fetched or stored.')

  let answer: FetchedRate[] = []
  try {
    answer = usableFetched(await source.fetchRates(), now)
  } catch {
    // The source's own message is left out: an address in it can carry a key.
  }
  if (answer.length === 0) console.warn(`exchange rates: no rate could be read from ${source.name}; the last dated rates are kept`)
  for (const rate of answer) await store.save(rate, source.name)

  const confirmed = new Set(answer.map((rate) => `${rate.currency} ${rate.date}`))
  return currentRates(await store.read(), now).map((rate) => ({
    ...rate,
    stale: rate.currency !== 'USD' && !confirmed.has(`${rate.currency} ${rate.date}`),
  }))
}
