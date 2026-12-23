'use client'

// A-2.9 (PRD PUB-8): one chosen currency for every price on the page. The server sends US dollars; the browser then
// takes the visitor's stored choice, or the currency of their locale. The choice stays in their browser.
import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from 'react'

import { BASE_CURRENCY, offeredRates, type Rate, shownCurrency } from '@/domain/currency'
import { track } from '@/lib/analytics'

import { noteCurrency } from './current'

const STORAGE_KEY = 'zi-currency'

type Currency = { currency: string; rate: Rate | null; offered: Rate[]; choose: (currency: string) => void }

// With no provider around them (a test, a preview) prices are in US dollars, which is also what the server sends.
const CurrencyContext = createContext<Currency>({
  currency: BASE_CURRENCY,
  rate: null,
  offered: [],
  choose: () => undefined,
})

export const useCurrency = (): Currency => useContext(CurrencyContext)

// Neither value changes while a page is open, except by choose() below, so there is nothing to subscribe to.
const subscribe = () => () => undefined
const browserLocale = (): string | undefined => window.navigator.language
const storedChoice = (): string | null => {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function CurrencyProvider({ rates, children }: { rates: Rate[]; children: ReactNode }) {
  // The server's answers (no locale, no choice) are also used for the first render in the browser, so the two match.
  const locale = useSyncExternalStore(subscribe, browserLocale, () => undefined)
  const stored = useSyncExternalStore(subscribe, storedChoice, () => null)
  const [picked, setPicked] = useState<string | null>(null)

  const offered = offeredRates(rates)
  const currency = shownCurrency(picked ?? stored, locale, rates)
  const rate = offered.find((r) => r.currency === currency) ?? null

  useEffect(() => {
    noteCurrency(currency)
    return () => noteCurrency(BASE_CURRENCY)
  }, [currency])

  const choose = (next: string) => {
    setPicked(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // The browser stores nothing: the choice lasts as long as the page is open.
    }
    track('zi_currency_change', { currency: next })
  }

  return <CurrencyContext.Provider value={{ currency, rate, offered, choose }}>{children}</CurrencyContext.Provider>
}
