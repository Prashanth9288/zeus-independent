// B-6.3 (P6-14) DRAFT, NOT APPROVED: the international terms line of the quote link, waiting for the accountant
// (AP-40). Domain code may not import a feature, so this is the one allowed copy of the line and the status in
// src/features/legal/wording.ts; tests/unit/whatsapp.test.ts pins both equal. Change them together, and only after
// the accountant's and counsel's written yes.

export type QuoteTermsStatus = 'draft' | 'approved'

/** quoteUrl() adds QUOTE_TERMS_LINE only when this is 'approved'. */
export const QUOTE_TERMS_STATUS: QuoteTermsStatus = 'draft'

export const QUOTE_TERMS_LINE =
  'Please also tell me how I can pay, how the watch is sent insured to my country, and which import duties and taxes I would pay.'
