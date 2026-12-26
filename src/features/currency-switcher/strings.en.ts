// A-6.8: the words around the currency choice.
export const en = {
  currency: 'Currency',
  inDollars: (code: string) => `Prices are shown in US dollars (${code}).`,
  converted: (day: string) => `Converted from US dollars at the rate of ${day}.`,
  stale: 'This is the last rate we could get.',
}
