'use client'

import { useId } from 'react'

import { BASE_CURRENCY } from '@/domain/currency'

import { useCurrency } from './CurrencyProvider'

// Contract C15: the currency selector in the brand page header and on the watch page. It takes no props. It shows the
// day of the rate in use, and says when that is only the last rate that could be read. The wording is provisional.
const rateDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export function CurrencySwitcher() {
  const { currency, rate, offered, choose } = useCurrency()
  const id = useId()
  const inDollars = <p>Prices are shown in US dollars ({BASE_CURRENCY}).</p>

  // Nothing to choose until a rate is stored.
  if (offered.length === 0) return inDollars

  return (
    <div>
      <label htmlFor={id}>Currency</label>{' '}
      <select id={id} value={currency} onChange={(event) => choose(event.target.value)}>
        {[BASE_CURRENCY, ...offered.map((r) => r.currency)].map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
      {rate ? (
        <p>
          Converted from US dollars at the rate of {rateDay.format(new Date(`${rate.date}T12:00:00.000Z`))}.
          {rate.stale ? ' This is the last rate we could get.' : null}
        </p>
      ) : (
        inDollars
      )}
    </div>
  )
}
