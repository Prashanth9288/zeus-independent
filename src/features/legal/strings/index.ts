// B-6.11 (PRD PUB-16): the legal lines in every language, one file per language, the layout of A-6.8. The blocks of this
// folder read the page's language with useLanguage() and take their words from here; an unknown language gets English.
import { ar } from './ar'
import { en } from './en'
import { fr } from './fr'
import { hi } from './hi'

export type LegalStrings = typeof en
export const LEGAL_STRINGS: Readonly<Record<string, LegalStrings>> = { en, ar, fr, hi }
export const legalStrings = (language: string): LegalStrings =>
  Object.hasOwn(LEGAL_STRINGS, language) ? LEGAL_STRINGS[language] : en

/**
 * A short fingerprint of a language's legal lines together with the English they were translated from (FNV-1a, 32
 * bits). It guards against an approval outliving its text by accident; it is not a security measure.
 */
export function legalFingerprint(code: string): string {
  const text = JSON.stringify([Object.hasOwn(LEGAL_STRINGS, code) ? LEGAL_STRINGS[code] : null, LEGAL_STRINGS.en])
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0
  return hash.toString(16).padStart(8, '0')
}

export type LegalReview =
  | { status: 'draft' }
  /** Counsel's written yes: the day, and legalFingerprint(code) of the text they approved. */
  | { status: 'approved'; approvedOn: string; fingerprint: string }

/**
 * Counsel's review of each translation of the legal lines (AP-25). A translation is a draft until counsel approves it in
 * writing; then its line becomes { status: 'approved', approvedOn, fingerprint } with the fingerprint of the approved
 * text. A language may be switched on (src/lib/seo/languages.ts) only while its approval matches the text as it is now:
 * a later change to the translation, or to the English in wording.ts, needs counsel again.
 * tests/unit/page-blocks/languages.test.tsx checks it.
 */
export const LEGAL_REVIEW: Readonly<Record<string, LegalReview>> = {
  ar: { status: 'draft' },
  fr: { status: 'draft' },
  hi: { status: 'draft' },
}

/** The languages in this list, other than English, whose legal lines as they are now counsel has not approved. */
export function waitingForCounsel(
  codes: readonly string[],
  review: Readonly<Record<string, LegalReview>> = LEGAL_REVIEW,
): string[] {
  return codes.filter((code) => {
    if (code === 'en') return false
    const line = Object.hasOwn(review, code) ? review[code] : undefined
    return !(line?.status === 'approved' && line.fingerprint === legalFingerprint(code))
  })
}
