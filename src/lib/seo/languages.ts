// A-6.8 (PRD PUB-16): the languages of the public pages. English is at the plain addresses; every other language is
// under /<code>/ (/fr, /fr/brands/…). Which languages there are, and who translates them, are the owner's answers
// (AP-40), so the list is empty.
//
// To add one: a file <code>.ts beside each en.ts (src/lib/seo/strings, src/features/hub/strings and
// src/features/brand-gallery/strings), strings.<code>.ts in src/features/currency-switcher, one line in each index.ts or
// strings.ts, and one line here. tests/unit/pages/languages.test.tsx fails while any of them is missing.

export type Language = {
  /** The code in the address and in hreflang, such as "fr" or "ar". */
  code: string
  /** The language's own name for itself, as the switch shows it. */
  name: string
  dir: 'ltr' | 'rtl'
  /** For dates, such as "fr-FR". */
  locale: string
}

export const DEFAULT_LANGUAGE = 'en'
const ENGLISH: Language = { code: DEFAULT_LANGUAGE, name: 'English', dir: 'ltr', locale: 'en-GB' }

/** The owner's list (AP-40). A code is two or three small letters, so it can never take the place of another page. */
export const EXTRA_LANGUAGES: Language[] = []

export const allLanguages = (): Language[] => [ENGLISH, ...EXTRA_LANGUAGES]

/** The added language with this code, or undefined (also for English, which has no prefix). */
export const extraLanguage = (code: string): Language | undefined => EXTRA_LANGUAGES.find((language) => language.code === code)

export const localeOf = (code: string): string => extraLanguage(code)?.locale ?? ENGLISH.locale

/** What goes before a page's path: nothing for English, "/fr" for French. */
export const languagePrefix = (code: string): string => (code === DEFAULT_LANGUAGE ? '' : `/${encodeURIComponent(code)}`)
