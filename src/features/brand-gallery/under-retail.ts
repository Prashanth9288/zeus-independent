// Contract C15, rule R4, decision D7: the one place that decides whether "Under retail" is shown. The brand cards and
// Person B's watch page both call it, so they can never disagree.
import type { BrandSummary, EditionType, ProductionStatus } from '@/server/queries'

/** What rule R4 reads from a watch. Person B's WatchCard and WatchDetailData already hold both fields. */
export type UnderRetailWatch = { editionType: EditionType; productionStatus: ProductionStatus }

/** What the brand supplies. The badge switch and its ticked evidence are read from the same object when it has them. */
export type UnderRetailBrand = { handle: string }

type Switches = Pick<BrandSummary, 'underRetail' | 'underRetailVerified'>

/**
 * The line for a card or a watch page, or null for none. All of these must hold: the brand's badge is on and the owner
 * ticked its evidence (both off unless said otherwise), the watch is in production, and its edition is regular or
 * limited. It says no percentage and no price.
 */
export function underRetailLine(watch: UnderRetailWatch, brand: UnderRetailBrand): string | null {
  const { underRetail, underRetailVerified } = brand as UnderRetailBrand & Switches
  if (underRetail !== true || underRetailVerified !== true) return null
  if (watch.productionStatus !== 'in_production') return null
  return watch.editionType === 'regular' || watch.editionType === 'limited' ? 'Under retail' : null
}
