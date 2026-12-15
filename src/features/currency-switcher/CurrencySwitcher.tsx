import { BASE_CURRENCY } from '@/domain/currency'

// A-1.3 stand-in (contract C15): the currency selector in the brand page header. It takes no props. A-2.9 replaces
// the inside (the currency starts from the visitor's locale, the visitor can change it, the date of the rate is shown,
// and zi_currency_change fires); the name and the empty props never change. For now it only says what is shown.
export function CurrencySwitcher() {
  return <p>Prices are shown in US dollars ({BASE_CURRENCY}).</p>
}
