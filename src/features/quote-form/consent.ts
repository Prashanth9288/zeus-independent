// B-6.12 (LEAD-4): the consent box of the quote form. The wording needs counsel (AP-25, AP-40): until the owner sends
// the approved text, this is a clearly marked PLACEHOLDER and the route stays switched off (ZI_QUOTE_FORM). When the
// approved text arrives, replace CONSENT_TEXT and give CONSENT_WORDING_VERSION a new name: every stored lead records
// the version its visitor saw.
export const CONSENT_WORDING_VERSION = 'placeholder-v0'

export const CONSENT_TEXT =
  'PLACEHOLDER, awaiting counsel (AP-25, AP-40): I agree that Zeus Independent may keep my name, country, WhatsApp ' +
  'number and email to answer this quote request and contact me about it.'
