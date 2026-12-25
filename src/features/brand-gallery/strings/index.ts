// A-6.8: one file per language. A new language is added here and in src/lib/seo/languages.ts.
import { en } from './en'

export type BrandStrings = typeof en
export const BRAND_STRINGS: Record<string, BrandStrings> = { en }
export const brandStrings = (language: string): BrandStrings => BRAND_STRINGS[language] ?? en
