import type { EditionType, ProductionStatus } from '@/server/queries'

export { BrandGallery } from './BrandGallery'

// A-1.3 stand-in (contract C15). A-2.4 fills in the inside and adds the cards, filters and pills of the brand page to
// this folder; the name and the two parameters never change.

/** What rule R4 reads from a watch. Person B's WatchCard and WatchDetailData already hold both fields. */
export type UnderRetailWatch = { editionType: EditionType; productionStatus: ProductionStatus }

/**
 * What the brand supplies. Today only the handle; B-2.3 adds the brand's badge switch and ticked evidence (D7) to the
 * page-data brand as optional fields, and A-2.4 then reads them from this same parameter, so BrandSummary can be
 * passed as it is.
 */
export type UnderRetailBrand = { handle: string }

/**
 * The "Under retail" line for a card or a watch page, or null for none. The one function both call, so the card and
 * the watch page can never disagree. A-2.4 makes it return a line only when all three hold: the brand's badge is on
 * with the owner's ticked evidence (D7), productionStatus is in_production, and editionType is regular or limited
 * (rule R4). Until then it always returns null: no badge, no percentage and no price claim is ever shown.
 */
export function underRetailLine(watch: UnderRetailWatch, brand: UnderRetailBrand): string | null {
  void watch
  void brand
  return null
}
