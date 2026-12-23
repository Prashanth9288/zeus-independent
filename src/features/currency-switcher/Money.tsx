'use client'

import { formatMoney } from '@/domain/currency'

import { useCurrency } from './CurrencyProvider'

// Contract C15: every price and estimate on a page goes through Money, so the currency changes in one place. `usd` is
// the stored value in US dollars, or null when there is no price yet; a missing, negative or non-finite amount shows
// nothing, because a blank price stays blank.
export function Money({ usd }: { usd: number | null }) {
  const money = useMoneyText()
  if (usd === null || !Number.isFinite(usd) || usd < 0) return null
  return <span>{money(usd)}</span>
}

// The same amount as a plain string, for places that cannot hold an element: a chart's labels and titles. For client
// components; the caller passes a real amount.
export function useMoneyText(): (usd: number) => string {
  const { rate } = useCurrency()
  return (usd) => formatMoney(usd, rate)
}
