'use client'

import type { ReactNode } from 'react'

import { useLanguage } from '@/components/ui/language'
import type { MarketBasis } from '@/server/queries'

import { dayInWords } from './copy'
import { type WatchWordPath, type WordArg, watchStrings, watchWord } from './strings'

// B-6.11 (PRD PUB-16): the watch page's words in the page's language. WatchDetail is a server component whose props
// never change (contract C7), so it cannot be told the language; these small browser blocks read it with useLanguage()
// (A-6.8: LanguageProvider around every page under /<code>/) and the server still sends them as finished HTML text.
// Only names and figures reach them, never a watch record.

/** One word of the page, by name, with its figures. */
export function WatchWords({ name, args }: { name: WatchWordPath; args?: readonly WordArg[] }) {
  return <>{watchWord(watchStrings(useLanguage()), name, args)}</>
}

/** "(based on dealer listings, 2 December 2026)", with the date written in the page's language. */
export function EstimateBasis({ basis, date }: { basis: MarketBasis; date: string }) {
  const t = watchStrings(useLanguage())
  return <>{t.basedOn(t.basis[basis], dayInWords(date, t.months))}</>
}

/** A part of the page with its name for screen readers in the page's language. */
export function WatchSection({ name, children }: { name: WatchWordPath; children: ReactNode }) {
  return <section aria-label={watchWord(watchStrings(useLanguage()), name)}>{children}</section>
}
