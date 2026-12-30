// B-6.11 (PRD PUB-16): the enquiry buttons' words in every language, one file per language (the layout of A-6.8).
import { ar } from './ar'
import { en } from './en'
import { fr } from './fr'
import { hi } from './hi'

export type EnquiryStrings = typeof en
export const ENQUIRY_STRINGS: Readonly<Record<string, EnquiryStrings>> = { en, ar, fr, hi }
export const enquiryStrings = (language: string): EnquiryStrings =>
  Object.hasOwn(ENQUIRY_STRINGS, language) ? ENQUIRY_STRINGS[language] : en

/**
 * A button's label in the page's language. The server blocks pass the English label (they cannot read the page's
 * language); this finds it by its English words. Anything that is not one of the English labels is shown as it is.
 */
export function enquiryLabel<T>(label: T, language: string): T | string {
  const name = (Object.keys(en) as (keyof EnquiryStrings)[]).find((key) => en[key] === label)
  return name ? enquiryStrings(language)[name] : label
}
