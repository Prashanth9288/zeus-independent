import type { EditionType, ProductionStatus } from '@/server/queries'

// PRD 4.1 and PUB-6: the watch page says whether the watch is still made and what kind of edition it is. The words for
// "in production" and "discontinued" are those of the brand page's filter. A status nobody has confirmed is left out,
// like an empty row of the specifications: the page never guesses.
const PRODUCTION_WORDS: Record<ProductionStatus, string | null> = {
  in_production: 'in production',
  discontinued: 'discontinued',
  unique_or_commission: 'unique piece or commission',
  not_confirmed: null,
}

type StatusFields = { productionStatus: ProductionStatus; editionType: EditionType }

/** The status in one line, for example "In production, limited edition"; null when nothing is known. */
export function statusLine({ productionStatus, editionType }: StatusFields): string | null {
  // A piece known to be unique says only that: "in production" or "or commission" beside it would contradict it.
  if (editionType === 'unique') return 'Unique piece'
  const made =
    PRODUCTION_WORDS[productionStatus] ?? (editionType === 'discontinued' ? 'discontinued' : null)
  // The same for "unique piece or commission, limited edition"; the row "Edition" in the details still gives the number.
  const limited = editionType === 'limited' && productionStatus !== 'unique_or_commission'
  const words = [made, limited ? 'limited edition' : null].filter(Boolean).join(', ')
  return words === '' ? null : words[0].toUpperCase() + words.slice(1)
}
