// A-6.8: the words around the currency choice. The converted line says what the European Central Bank asks for: its name
// as the source, and that the figure is worked out from its rates (AP-21).
export const en = {
  currency: 'Currency',
  inDollars: (code: string) => `Prices are shown in US dollars (${code}).`,
  converted: (day: string) =>
    `Approximate: converted from US dollars at the rate of ${day}, worked out from European Central Bank reference rates.`,
  stale: 'This is the last rate we could get.',
}
