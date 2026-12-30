// B-6.11 (PRD PUB-16): the watch page's words in every language, one file per language (the layout of A-6.8). The watch
// page's props never change (contract C7), so its words are drawn by small browser blocks (WatchWords.tsx) that read the
// page's language with useLanguage(). An unknown language gets English.
import { ar } from './ar'
import { en } from './en'
import { fr } from './fr'
import { hi } from './hi'

export { en } from './en'
export type { AmountWords, EndWords } from './en'
export type WatchStrings = typeof en
export const WATCH_STRINGS: Readonly<Record<string, WatchStrings>> = { en, ar, fr, hi }
export const watchStrings = (language: string): WatchStrings =>
  Object.hasOwn(WATCH_STRINGS, language) ? WATCH_STRINGS[language] : en

/** What a word with figures in it takes: a number, a stored text, or nothing. */
export type WordArg = string | number | null
type Word = string | ((...args: never[]) => string)
type PathsOf<T> = {
  [K in keyof T & string]: T[K] extends Word
    ? K
    : T[K] extends readonly unknown[] | ((...args: never[]) => unknown)
      ? never
      : T[K] extends object
        ? `${K}.${PathsOf<T[K]>}`
        : never
}[keyof T & string]
/** The name of one word, such as "retailPrice", "specs.dial" or "estimateRange.between". */
export type WatchWordPath = PathsOf<WatchStrings>

/**
 * The word with this name; a word with figures in it ("72 hours") is given its figures. A name that is not in the
 * strings (a stored value that is not one of ours) gives nothing, never a value inherited from Object.
 */
export function watchWord(t: WatchStrings, path: WatchWordPath, args: readonly WordArg[] = []): string {
  let value: unknown = t
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return ''
    value = (value as Record<string, unknown>)[key]
  }
  if (typeof value === 'function') return (value as (...a: readonly WordArg[]) => string)(...args)
  return typeof value === 'string' ? value : ''
}
