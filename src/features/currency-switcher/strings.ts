// A-6.8: one file per language. A new language is added here and in src/lib/seo/languages.ts.
import { en } from './strings.en'

export type CurrencyStrings = typeof en
export const CURRENCY_STRINGS: Record<string, CurrencyStrings> = { en }
export const currencyStrings = (language: string): CurrencyStrings => CURRENCY_STRINGS[language] ?? en
