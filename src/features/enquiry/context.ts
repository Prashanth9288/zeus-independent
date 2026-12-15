// B-2.1: what a click records besides brand and watch (contract C7: country and currency are read on the client,
// never passed as props). Read at click time, so the server render and the first client render stay the same.
//
// Country: the region of the browser language (en-IN -> IN); left out when the language names no two-letter
// region. GA4 adds its own country from the visitor's network as well.
// Currency: prices are stored in US dollars and Person A's CurrencySwitcher stand-in shows US dollars, so this is
// 'USD' until A-2.9 exposes the visitor's chosen currency (a [for A] request names the function this reads then).
export type ClickContext = { country?: string; currency: string }

export function clickContext(): ClickContext {
  const region = typeof navigator === 'undefined' ? undefined : /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(navigator.language ?? '')?.[1]
  return region ? { country: region.toUpperCase(), currency: 'USD' } : { currency: 'USD' }
}
