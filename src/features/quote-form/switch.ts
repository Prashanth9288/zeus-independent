import { consentAllowsOpening } from '@/lib/consent-guard'

import { CONSENT_WORDING_VERSION } from './consent'

// B-6.12: the quote form and its route are OFF until the owner's yes to the consent wording and the form (AP-40, after
// counsel, AP-25). The owner sets ZI_QUOTE_FORM=on in the host's settings; anything else keeps both switched off.
// Read on the server only: in a browser the setting is not there, so the form stays hidden.
// Finding 72: "on" alone does not open it for real visitors while the consent wording is still the placeholder
// (src/lib/consent-guard.ts); this computer, the tests and the password-protected staging site still can.
export function quoteFormSwitchedOn(
  env: Record<string, string | undefined> = process.env,
  wordingVersion: string = CONSENT_WORDING_VERSION,
): boolean {
  if ((env.ZI_QUOTE_FORM ?? '').trim() !== 'on') return false
  return consentAllowsOpening('ZI_QUOTE_FORM', 'src/features/quote-form/consent.ts', env, wordingVersion)
}
