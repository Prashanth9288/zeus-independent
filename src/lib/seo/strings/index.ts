// A-6.8: one file per language. A new language is added here and in the list in ../languages.ts.
import { en } from './en'

export type HeadStrings = typeof en
export const HEAD_STRINGS: Record<string, HeadStrings> = { en }
export const headStrings = (language: string): HeadStrings => HEAD_STRINGS[language] ?? en
