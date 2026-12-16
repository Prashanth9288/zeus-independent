// B-2.1: what a click records besides brand and watch (contract C7: read on the client, never passed as props).
//
// Currency: prices are stored in US dollars and Person A's CurrencySwitcher stand-in shows US dollars, so this is
// 'USD' until A-2.9 exposes the visitor's chosen currency (a [for A] request names the function this reads then).
// Country: not guessed here. The browser language says nothing reliable about where a visitor is (most browsers
// say en-US anywhere); GA4 adds its own country to every event, and B-2.2 stores the country from the server
// request (ruling of 15 Dec 2026, after the independent check).
export type ClickContext = { currency: string }

export function clickContext(): ClickContext {
  return { currency: 'USD' }
}
