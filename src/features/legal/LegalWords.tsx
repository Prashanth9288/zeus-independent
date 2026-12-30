'use client'

import { useLanguage } from '@/components/ui/language'

import { type LegalStrings, legalStrings } from './strings'

type LegalWord = { [K in keyof LegalStrings]: LegalStrings[K] extends string ? K : never }[keyof LegalStrings]

/**
 * B-6.11: one of the approved labels (wording.ts) in the page's language, for a server block that cannot be told the
 * language: the retail-price label, the undated-price words and the model label of the watch page.
 */
export function LegalWords({ name }: { name: LegalWord }) {
  return <>{legalStrings(useLanguage())[name]}</>
}
