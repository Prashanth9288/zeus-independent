// A-2.9 (contract C15): the server block that reads the stored rates and hands them to Money and CurrencySwitcher.
// The layout mounts it once, so no page reads the rates itself (guide section 6.3).
import type { ReactNode } from 'react'

import type { Rate } from '@/domain/currency'

import { CurrencyProvider } from './CurrencyProvider'
import { loadRates } from './load-rates'

export async function CurrencyRates({ children }: { children: ReactNode }) {
  let rates: Rate[] = []
  try {
    rates = await loadRates()
  } catch {
    // The failure's own message is left out: it can carry the database's address.
    console.warn('exchange rates could not be read; prices are shown in US dollars')
  }
  return <CurrencyProvider rates={rates}>{children}</CurrencyProvider>
}
