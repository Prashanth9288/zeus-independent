// A-2.8, AP-21 (the owner's yes of 26 December 2026): the European Central Bank's daily euro reference rates, for every
// currency it publishes. The bank allows free use when it is named as the source and a changed figure is said to be
// changed; the line under a converted price does both. It publishes the rates for information, not for transactions,
// so a converted price is always called approximate.
import type { FetchedRate, FxSource } from './source'

export const ECB_DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'

const TIME_LIMIT_MS = 10_000

const unreadable = (what: string) => new Error(`the European Central Bank file could not be used: ${what}`)

// The bank's figures have at most six or seven digits; eight keep all of that and drop the noise of the division.
const rounded = (value: number) => Number(value.toPrecision(8))

/**
 * The bank writes how much of each currency one euro buys; we store how much one US dollar buys. So each rate is
 * divided by the dollar's, and the euro is one divided by it. A file without exactly one date and a usable dollar rate
 * is refused whole: the job then keeps the last dated rates.
 */
export function readEcbRates(xml: string): FetchedRate[] {
  const days = [...xml.matchAll(/<Cube\s+time=(['"])(\d{4}-\d{2}-\d{2})\1/g)].map((found) => found[2])
  if (days.length !== 1) throw unreadable(`${days.length} dates in it, not one`)
  const [date] = days

  const perEuro = new Map(
    [...xml.matchAll(/<Cube\s+currency=(['"])([A-Z]{3})\1\s+rate=(['"])(\d+(?:\.\d+)?)\3/g)].map((found) => [
      found[2],
      Number(found[4]),
    ]),
  )
  const dollars = perEuro.get('USD')
  if (!dollars) throw unreadable('no US dollar rate in it')
  perEuro.delete('USD')

  return [
    { currency: 'EUR', date, perUsd: rounded(1 / dollars) },
    ...[...perEuro].map(([currency, rate]) => ({ currency, date, perUsd: rounded(rate / dollars) })),
  ]
}

export const ecbSource: FxSource = {
  name: 'European Central Bank euro reference rates',
  async fetchRates() {
    const response = await fetch(ECB_DAILY_URL, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIME_LIMIT_MS),
    })
    if (!response.ok) throw unreadable(`the bank answered ${response.status}`)
    return readEcbRates(await response.text())
  },
}
