// B-6.11 (PRD PUB-16): every English word of the watch page that is ours. Brand names, titles, references, credits,
// descriptions and other stored facts are data and are not translated; the legal lines are in src/features/legal/strings.
// The other languages (ar.ts, fr.ts, hi.ts) have the same names; a missing one is a type error.

/** The words around an estimate: lead, the low figure, between, the high figure, tail. */
export type AmountWords = { lead: string; between: string; tail: string }
/** The words around a figure that has only one end: lead, the figure, tail. */
export type EndWords = { lead: string; tail: string }

export const en = {
  // The specification rows (specRows), in page order.
  specs: {
    reference: 'Reference',
    case: 'Case',
    diameter: 'Diameter',
    thickness: 'Thickness',
    dial: 'Dial',
    strap: 'Strap or bracelet',
    movement: 'Movement',
    calibre: 'Calibre',
    powerReserve: 'Power reserve',
    waterResistance: 'Water resistance',
    complications: 'Complications',
    edition: 'Edition',
    years: 'Years',
  },
  mm: (n: number) => `${n} mm`,
  yearsFromTo: (from: number, to: number) => `${from} to ${to}`,
  yearsSince: (from: number) => `Since ${from}`,
  hours: (n: number) => `${n} hours`,
  metres: (n: number) => `${n} m`,
  limitedTo: (n: number) => `Limited to ${n} ${n === 1 ? 'piece' : 'pieces'}`,

  // The market chip and the estimate line. Person A's brand cards use the same English words (a test keeps them equal).
  position: {
    above: 'Market above retail',
    around: 'Market around retail',
    below: 'Market below retail',
  },
  basis: {
    brand_list_price: 'brand list price',
    auction_results: 'auction results',
    dealer_listings: 'dealer listings',
    mixed: 'mixed',
  },
  estimate: 'Estimate:',
  estimateRange: { lead: '', between: ' to ', tail: '' } as AmountWords,
  estimateFrom: { lead: 'from ', tail: '' } as EndWords,
  estimateUpTo: { lead: 'up to ', tail: '' } as EndWords,
  basedOn: (basis: string, day: string | null) => `(based on ${basis}${day ? `, ${day}` : ''})`,
  sourceNumber: (n: number) => `source ${n}`,

  // The retail price line.
  // The date of an estimate, "2 December 2026": day, month, year, the same on the server and in every browser.
  months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as readonly string[],
  /** Between the retail-price label and its date. */
  comma: ', ',

  retailPrice: 'Retail price:',
  asOf: (day: string) => `as of ${day}`,
  source: 'source',

  underRetail: 'Under retail',
  seeInStore: (brand: string) => `See what ${brand} has in store`,
  priceSection: 'Price',
  detailsSection: 'Details',
  otherVersions: 'Other versions of this model',

  // The value chart (ValueChart, ValueChartMarks).
  chartCaption: 'Recorded yearly prices only; nothing is drawn between the years.',
  chartLabel: (list: string) => `Yearly prices: ${list}`,

  // The detail sheet (WatchSheet).
  close: 'Close',

  // The watch page layout of B-2.6 (pull request #172: Breadcrumb, status.ts, PhotoGallery, PhotoStrip). Not used until
  // #172 is merged; then those parts take their words from here.
  layout: {
    allBrands: 'All brands',
    breadcrumb: 'Breadcrumb',
    inProduction: 'in production',
    discontinued: 'discontinued',
    uniqueOrCommission: 'unique piece or commission',
    uniquePiece: 'Unique piece',
    limitedEdition: 'limited edition',
    listSeparator: ', ',
    lastChecked: (day: string) => `Details last checked ${day}`,
    yearlyPrices: 'Yearly prices',
    photosOf: (title: string) => `Photos of ${title}`,
    photo: 'Photo ',
    photoPosition: (at: number, count: number) => `${at} of ${count}`,
    previousPhoto: 'Previous photo',
    nextPhoto: 'Next photo',
  },
}
