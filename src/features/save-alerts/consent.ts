// B-6.6 (PUB-15): the consent box of the save-and-alert form. The wording needs counsel (AP-25, AP-40): until the owner
// sends the approved text, this is a clearly marked PLACEHOLDER and the route stays switched off (ZI_SAVE_ALERTS). When
// the approved text arrives, replace ALERT_CONSENT_TEXT and give ALERT_CONSENT_WORDING_VERSION a new name: every stored
// alert contact records the version its visitor saw.
export const ALERT_CONSENT_WORDING_VERSION = 'placeholder-v0'

export const ALERT_CONSENT_TEXT =
  'PLACEHOLDER, awaiting counsel (AP-25, AP-40): I agree that Zeus Independent may keep my email to tell me when the ' +
  'market note for this watch changes. Every email has a link to stop and delete my address.'
