// B-2.1: what a click records besides brand and watch (contract C7: read on the client, never passed as props).
//
// Currency: the currency the visitor has chosen in Person A's currency switcher (A-2.9, `currentCurrency()`, contract
// C7); US dollars until they choose another, and always on the server.
// Country: not guessed here. The browser language says nothing reliable about where a visitor is (most browsers
// say en-US anywhere); GA4 adds its own country to every event, and B-2.2 stores the country from the server
// request (ruling of 15 Dec 2026, after the independent check).
import { currentCurrency } from '@/features/currency-switcher'

export type ClickContext = { currency: string }

export function clickContext(): ClickContext {
  return { currency: currentCurrency() }
}
