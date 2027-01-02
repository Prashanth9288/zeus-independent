import { consentAllowsOpening } from '@/lib/consent-guard'

import { ALERT_CONSENT_WORDING_VERSION } from './consent'

// B-6.6: save-and-alert (the form, its route, the confirmation link and the daily alert check) is OFF until the owner's
// yes to the consent wording and the feature (AP-40, after counsel, AP-25). The owner sets ZI_SAVE_ALERTS=on in the
// host's settings; anything else keeps it switched off. Unsubscribing works either way. Read on the server only: in a
// browser the setting is not there, so the control stays hidden.
// Finding 72: "on" alone does not open it for real visitors while the consent wording is still the placeholder
// (src/lib/consent-guard.ts); this computer, the tests and the password-protected staging site still can.
export function saveAlertsSwitchedOn(
  env: Record<string, string | undefined> = process.env,
  wordingVersion: string = ALERT_CONSENT_WORDING_VERSION,
): boolean {
  if ((env.ZI_SAVE_ALERTS ?? '').trim() !== 'on') return false
  return consentAllowsOpening('ZI_SAVE_ALERTS', 'src/features/save-alerts/consent.ts', env, wordingVersion)
}
