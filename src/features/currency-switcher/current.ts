// The currency on screen, for code outside React: Person B's click events read it (contract C7). Only the provider
// writes it, in the browser; on the server it stays US dollars.
import { BASE_CURRENCY } from '@/domain/currency'

let shown: string = BASE_CURRENCY

export const currentCurrency = (): string => shown

export const noteCurrency = (currency: string): void => {
  shown = currency
}
