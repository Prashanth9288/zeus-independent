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

export function CurrencySwitcher() {
  const { currency, rate, offered, choose } = useCurrency()
  const id = useId()
  const language = useLanguage()
  const words = currencyStrings(language)
  const inDollars = <p data-currency>{words.inDollars(BASE_CURRENCY)}</p>

  // Nothing to choose until a rate is stored.
  if (offered.length === 0) return inDollars

  return (
    <div data-currency>
      <label htmlFor={id}>{words.currency}</label>{' '}
      <select id={id} value={currency} onChange={(event) => choose(event.target.value)}>
        {[BASE_CURRENCY, ...offered.map((r) => r.currency)].map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
      {rate ? (
        <p>
          {words.converted(rateDay(localeOf(language)).format(new Date(`${rate.date}T12:00:00.000Z`)))}
          {rate.stale ? ` ${words.stale}` : null}
        </p>
      ) : (
        inDollars
      )}
    </div>
  )
}
