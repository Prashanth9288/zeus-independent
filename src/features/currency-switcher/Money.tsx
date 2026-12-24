'use client'

import { formatMoney } from '@/domain/currency'

import { useCurrency } from './CurrencyProvider'

// Contract C15: every price and estimate on a page goes through Money, so the currency changes in one place. `usd` is
// the stored value in US dollars, or null when there is no price yet.
export function Money({ usd }: { usd: number | null }) {
  const text = useMoneyText()(usd)
  return text ? <span>{text}</span> : null
}

// The same amount as a plain string, for places that cannot hold an element: a chart's labels and titles. For client
// components. A missing, negative or non-finite amount gives an empty string, because a blank price stays blank.
export function useMoneyText(): (usd: number | null) => string {
  const { rate } = useCurrency()
  return (usd) => (usd === null || !Number.isFinite(usd) || usd < 0 ? '' : formatMoney(usd, rate))
}
