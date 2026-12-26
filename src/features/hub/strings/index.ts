// A-6.8: one file per language. A new language is added here and in src/lib/seo/languages.ts.
import { en } from './en'

export type HubStrings = typeof en
export const HUB_STRINGS: Record<string, HubStrings> = { en }
export const hubStrings = (language: string): HubStrings => HUB_STRINGS[language] ?? en
