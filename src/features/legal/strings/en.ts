// B-6.11 (PRD PUB-16): the English legal lines, by name. Every approved sentence stays in ../wording.ts (B-2.8), the one
// file the owner and counsel review; this file only points at it, so English cannot drift from the approved wording.
// The other languages (ar.ts, fr.ts, hi.ts) have the same names; a missing one is a type error.
import {
  DEALER_NOTICE,
  DUTIES_NOTICE,
  ESTIMATE_DISCLAIMER,
  MODEL_SCOPE_LABEL,
  RETAIL_PRICE_LABEL,
  TRUST_PROMISES,
  UNDATED_PRICE,
  UNVERIFIED_MARKER,
  WRITTEN_QUOTE_LINE,
} from '../wording'

export const en = {
  estimateDisclaimer: ESTIMATE_DISCLAIMER,
  writtenQuoteLine: WRITTEN_QUOTE_LINE,
  dutiesNotice: DUTIES_NOTICE,
  dealerNotice: DEALER_NOTICE,
  /** The footer's promises, in the same order as TRUST_PROMISES. */
  trustPromises: TRUST_PROMISES as readonly string[],
  retailPriceLabel: RETAIL_PRICE_LABEL,
  undatedPrice: UNDATED_PRICE,
  unverifiedMarker: UNVERIFIED_MARKER,
  modelScopeLabel: MODEL_SCOPE_LABEL,
  /** The name screen readers give the block of price lines. */
  aboutPrices: 'About prices',
  // The line under every photo (PhotoCredit): "Photo: <credit> · source · Ask us to remove it".
  photo: 'Photo: ',
  source: 'source',
  removePhoto: 'Ask us to remove it',
}
