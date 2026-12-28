// Contract C15: pure currency pieces, with no React, Next.js or Payload (the domain layer rule). Prices are stored in
// US dollars only (PRD PUB-8); other currencies are only ever a conversion for display.

/** The one currency prices are stored in. */
export const BASE_CURRENCY = 'USD'

/**
 * One day's rate for one currency, as getRates() (src/server/fx/) returns it.
 * perUsd: how many units of this currency one US dollar buys. date: the day the rate was published (YYYY-MM-DD),
 * never missing: an undated rate is never shown. stale: true when the source could not be reached today and this is
 * the last dated rate that was kept.
 */
export type Rate = { currency: string; perUsd: number; date: string; stale: boolean }

// Whole units: estimates are shown without cents. 'code' writes USD, not a bare dollar sign, because the sign alone is
// read as local dollars in some countries.
const wholeUnits = (currency: string) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })

const usd = wholeUnits(BASE_CURRENCY)

/** "USD 12,345": a US dollar amount for display. Callers pass a finite number (Money checks before it calls). */
export function formatUsd(amount: number): string {
  return usd.format(amount)
}

/**
 * The rates a visitor may be shown: a currency of OFFERED_CURRENCIES with a date and a positive number. The US dollar is
 * not a conversion.
 */
export function offeredRates(rates: readonly Rate[]): Rate[] {
  return rates.filter(
    ({ currency, date, perUsd }) =>
      currency !== BASE_CURRENCY &&
      OFFERED_CURRENCIES.includes(currency) &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(perUsd) &&
      perUsd > 0,
  )
}

/** A stored US dollar amount in the currency of `rate`, or in US dollars when there is none. */
export function formatMoney(amountUsd: number, rate: Rate | null): string {
  return rate ? wholeUnits(rate.currency).format(amountUsd * rate.perUsd) : formatUsd(amountUsd)
}

const EURO_REGIONS = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'

// The region of a locale to the currency used there. Only a currency with a stored rate is ever chosen.
const CURRENCY_BY_REGION: Record<string, string> = {
  ...Object.fromEntries(EURO_REGIONS.split(' ').map((region) => [region, 'EUR'])),
  AE: 'AED',
  AU: 'AUD',
  BD: 'BDT',
  BR: 'BRL',
  CA: 'CAD',
  CH: 'CHF',
  CN: 'CNY',
  CZ: 'CZK',
  DK: 'DKK',
  GB: 'GBP',
  HK: 'HKD',
  HU: 'HUF',
  ID: 'IDR',
  IL: 'ILS',
  IN: 'INR',
  IS: 'ISK',
  JP: 'JPY',
  KR: 'KRW',
  KW: 'KWD',
  LK: 'LKR',
  MX: 'MXN',
  MY: 'MYR',
  NO: 'NOK',
  NP: 'NPR',
  NZ: 'NZD',
  PH: 'PHP',
  PK: 'PKR',
  PL: 'PLN',
  QA: 'QAR',
  RO: 'RON',
  SA: 'SAR',
  SE: 'SEK',
  SG: 'SGD',
  TH: 'THB',
  TR: 'TRY',
  VN: 'VND',
  ZA: 'ZAR',
}

/**
 * Every currency a visitor may ever be offered: US dollars and the currency of each region above. The enquiry click
 * (Person B's record-click.ts) accepts the same list, so a choice made here is never refused there (issue 119).
 */
export const OFFERED_CURRENCIES: readonly string[] = [
  BASE_CURRENCY,
  ...[...new Set(Object.values(CURRENCY_BY_REGION))].sort(),
]

/** The currency of a visitor's locale ("en-IN", "hi", "de-DE") when a rate for it is offered, else US dollars. */
export function currencyForLocale(locale: string, rates: readonly Rate[]): string {
  let region: string | undefined
  try {
    region = new Intl.Locale(locale).maximize().region
  } catch {
    return BASE_CURRENCY
  }
  const currency = region ? CURRENCY_BY_REGION[region] : undefined
  return offeredRates(rates).some((rate) => rate.currency === currency) ? (currency as string) : BASE_CURRENCY
}

/**
 * The currency on screen: the visitor's own choice while it is still offered, else their locale's. `locale` is
 * undefined while the browser is not known (on the server), and then it is US dollars.
 */
export function shownCurrency(choice: string | null, locale: string | undefined, rates: readonly Rate[]): string {
  if (locale === undefined) return BASE_CURRENCY
  if (choice !== null && (choice === BASE_CURRENCY || offeredRates(rates).some((rate) => rate.currency === choice))) {
    return choice
  }
  return currencyForLocale(locale, rates)
}
