import { formatUsd } from '@/domain/currency'

// A-1.3 stand-in (contract C15): every price and estimate on a page goes through Money, so A-2.9 can change the
// currency in one place. `usd` is the stored value in US dollars, or null when there is no price yet; a missing,
// negative or non-finite amount shows nothing, because a blank price stays blank. A-2.9 fills in the conversion;
// the name and the prop never change.
export function Money({ usd }: { usd: number | null }) {
  if (usd === null || !Number.isFinite(usd) || usd < 0) return null
  return <span>{formatUsd(usd)}</span>
}
