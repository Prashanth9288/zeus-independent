// B-6.6 and B-6.12 (guide finding 72): a form that asks a visitor for consent stays closed for real visitors while its
// consent wording is still the marked placeholder (counsel's text is AP-25, the owner's yes to the feature is AP-40).
// Setting ZI_SAVE_ALERTS or ZI_QUOTE_FORM to "on" is not enough on its own: the wording must also carry a real version
// name, which is what happens when the approved text replaces the placeholder (the consent.ts of the feature).
// "Real visitors" means the production build that is not behind the staging password (ZI_PAGE_GUARD=password, B-2.4):
// this computer, the tests and the password-protected staging site can still open the forms, so counsel and the owner
// can look at them. No imports on purpose: the feature switches that call this are also pulled into page code.

type Env = Record<string, string | undefined>

/** True when real visitors can reach this server: the production build that is not behind the staging password. */
export function realVisitorsCanReach(env: Env): boolean {
  return env.NODE_ENV === 'production' && (env.ZI_PAGE_GUARD ?? '').trim() !== 'password'
}

/** A wording version nobody approved: empty, or named "placeholder...". */
export function isPlaceholderWording(version: string): boolean {
  const name = version.trim()
  return name === '' || /^placeholder/i.test(name)
}

const told = new Set<string>()

/** For the tests: forget which settings were already reported. */
export function resetConsentGuardNotices(): void {
  told.clear()
}

/**
 * Whether a form the owner switched on may open. It may not while real visitors can reach the server and the consent
 * wording is a placeholder; the reason is logged once per setting and server process (the wording's version name only,
 * never a setting's value).
 */
export function consentAllowsOpening(setting: string, consentFile: string, env: Env, wordingVersion: string): boolean {
  if (!realVisitorsCanReach(env) || !isPlaceholderWording(wordingVersion)) return true
  if (!told.has(setting)) {
    told.add(setting)
    console.error(
      `[consent] ${setting}=on is ignored: the consent wording "${wordingVersion}" in ${consentFile} is still a placeholder ` +
        '(counsel AP-25, owner AP-40), so the form stays closed for real visitors. Put the approved text there with a new ' +
        'version name. The staging site (ZI_PAGE_GUARD=password) and this computer still open it.',
    )
  }
  return false
}
