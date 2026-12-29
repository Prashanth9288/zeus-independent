// B-2.8 (PRD PUB-13, PUB-10): every sentence the public pages say about prices, estimates, duties and trust, in ONE
// file, so the owner (AP-17) and counsel (AP-25, before Phase 3) review them in one place and a change is one edit.
// No other file writes these sentences itself (tests/unit/page-blocks/legal.test.tsx checks it).
//
// Status (27 Dec 2026): the written-quote line, the retail-price label, the 'unverified' marker and the model label are
// the guide's own words. The estimate disclaimer and the duties notice are drafts in plain words, waiting for the
// owner's yes (AP-17) and counsel's review (AP-25). The two trust promises were approved word for word by the
// owner on 26 Dec 2026 (AP-17). The dealer line was added on 29 Dec 2026; counsel reviews it too (AP-25).

/** Under every estimate and in the footer: an estimate is a guide, never a price we offer. */
export const ESTIMATE_DISCLAIMER =
  'Estimates are a guide based on public sales and listings. They are not an offer, a valuation or a selling price.'

/** The only way a price is given. */
export const WRITTEN_QUOTE_LINE = 'The final price is given in a written quote on WhatsApp.'

/**
 * On every brand and watch page (PUB-13): we do not speak for the brand. Not in the footer: that is on pages with many
 * brands or none, where "this brand" names nothing.
 */
export const DEALER_NOTICE = 'We are not an authorised dealer of this brand unless we say so.'

/** Who pays duties and taxes on a delivery abroad. */
export const DUTIES_NOTICE = 'Buyers pay any import duties and taxes due in their country.'

// B-6.3 (P6-14) DRAFT, NOT APPROVED: the international selling terms (payment, insured shipping, duties, delivery
// country), drafted on 27 Dec 2026 at the owner's request, waiting for the accountant (AP-40) and counsel (AP-25).
// Nothing below is shown to visitors: the FAQ is rendered nowhere, it is not exported from index.ts, and quoteUrl()
// adds the quote line only once the status is 'approved'. The accountant's questions: ops/legal/international-terms.md.
// On approval, set the status here AND QUOTE_TERMS_STATUS in src/domain/whatsapp/quote-terms.ts (a test pins them).

/** 'draft' until the accountant (AP-40) and counsel (AP-25) approve the terms in writing. */
export type InternationalTermsStatus = 'draft' | 'approved'
export const INTERNATIONAL_TERMS_STATUS: InternationalTermsStatus = 'draft'

/** DRAFT: the line a quote request adds once approved. The visitor asks; it promises nothing. */
export const QUOTE_TERMS_LINE_DRAFT =
  'Please also tell me how I can pay, how the watch is sent insured to my country, and which import duties and taxes I would pay.'

/** DRAFT: the selling-terms questions and answers for the FAQ. No page shows them yet. */
export const INTERNATIONAL_TERMS_FAQ_DRAFT: readonly { question: string; answer: string }[] = [
  {
    question: 'How do I pay for a watch?',
    answer:
      'By bank transfer, only to the account in our registered business name that your written quote shows, or through an escrow service that we both agree to in writing. We never change our bank details by message and we never send a payment or escrow link: before you pay, confirm the details by calling the number shown on this site. We send the watch once your payment has cleared.',
  },
  {
    question: 'How is the watch sent?',
    answer:
      'By an insured carrier. Your written quote names the carrier, the insurance and the shipping cost.',
  },
  {
    question: 'Who pays import duties and taxes?',
    answer:
      'The buyer pays any import duties, taxes and customs fees charged in the delivery country, usually to the carrier or to customs on delivery. They are not part of the quoted price unless your written quote says so.',
  },
  {
    question: 'Which countries do you deliver to?',
    answer:
      'We deliver only to the country named in your written quote, to the buyer’s own address there. We cannot send to every country; ask us on WhatsApp before you decide.',
  },
]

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
