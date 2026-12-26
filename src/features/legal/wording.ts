// B-2.8 (PRD PUB-13, PUB-10): every sentence the public pages say about prices, estimates, duties and trust, in ONE
// file, so the owner (AP-17) and counsel (AP-25, before Phase 3) review them in one place and a change is one edit.
// No other file writes these sentences itself (tests/unit/page-blocks/legal.test.tsx checks it).
//
// Status (24 Dec 2026): the written-quote line, the retail-price label, the 'unverified' marker and the model label are
// the guide's own words. The estimate disclaimer and the duties notice are drafts in plain words, waiting for the
// owner's yes (AP-17) and counsel's review (AP-25). The two trust promises were approved word for word by the
// owner on 26 Dec 2026 (AP-17).

/** Under every estimate and in the footer: an estimate is a guide, never a price we offer. */
export const ESTIMATE_DISCLAIMER =
  'Estimates are a guide based on public sales and listings. They are not an offer, a valuation or a selling price.'

/** The only way a price is given. */
export const WRITTEN_QUOTE_LINE = 'The final price is given in a written quote on WhatsApp.'

/** Who pays duties and taxes on a delivery abroad. */
export const DUTIES_NOTICE = 'Buyers pay any import duties and taxes due in their country.'

/** Beside every retail price: what the figure is. */
export const RETAIL_PRICE_LABEL = 'Official brand list price for a new piece'

/** Beside a retail price whose date we do not have: never show a price as if it were current. */
export const UNDATED_PRICE = 'date not recorded'

/** After a brand story that is not checked against a source. */
export const UNVERIFIED_MARKER = 'unverified'

/** Added to an estimate when the market note covers the whole model, not only this reference. */
export const MODEL_SCOPE_LABEL = 'for this model in all versions'

/**
 * The promises the footer makes about the business. The owner approved these two word for word on 26 Dec 2026 (AP-17;
 * they match the shop's own policies: returns only for a watch that arrives damaged). Counsel reviews them with the rest
 * of this file (AP-25). Never promised: a provenance file, live video viewing or a buy-back.
 */
export const TRUST_PROMISES: readonly string[] = [
  'We check every watch for authenticity before we send it. If you report a doubt within 7 days of delivery and the watch is proved not genuine under our terms, we refund the full price you paid.',
  'If your watch arrives damaged, tell us within 24 hours of delivery. If we approve your claim, we replace the watch or refund it.',
]
