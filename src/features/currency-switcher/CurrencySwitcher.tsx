'use client'

import { useId } from 'react'

import { useLanguage } from '@/components/ui/language'
import { BASE_CURRENCY } from '@/domain/currency'
import { localeOf } from '@/lib/seo/languages'

import { useCurrency } from './CurrencyProvider'
import { currencyStrings } from './strings'

// Contract C15: the currency selector in the brand page header and on the watch page. It takes no props. It shows the
// day of the rate in use, and says when that is only the last rate that could be read. The wording is provisional.
const rateDay = (locale: string) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

// The classes of the other form fields of the public pages, so the menu does not look like a different control.
const FIELD = 'zi:border zi:border-border zi:rounded-md zi:bg-background zi:p-2'
const NOTE = 'zi:m-0 zi:text-sm zi:text-muted-foreground'

export function CurrencySwitcher() {
  const { currency, rate, offered, choose } = useCurrency()
  const id = useId()
  const language = useLanguage()
  const words = currencyStrings(language)
  // Nothing to choose until a rate is stored.
  if (offered.length === 0)
    return (
      <p data-currency className={NOTE}>
        {words.inDollars(BASE_CURRENCY)}
      </p>
    )

  return (
    <div data-currency className="zi:flex zi:flex-wrap zi:items-center zi:gap-2">
      <label htmlFor={id} className="zi:text-sm">
        {words.currency}
      </label>
      <select id={id} className={FIELD} value={currency} onChange={(event) => choose(event.target.value)}>
        {[BASE_CURRENCY, ...offered.map((r) => r.currency)].map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
      <p className={`zi:basis-full ${NOTE}`}>
        {rate ? (
          <>
            {words.converted(rateDay(localeOf(language)).format(new Date(`${rate.date}T12:00:00.000Z`)))}
            {rate.stale ? ` ${words.stale}` : null}
          </>
        ) : (
          words.inDollars(BASE_CURRENCY)
        )}
      </p>
    </div>
  )
}
