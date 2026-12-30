'use client'

import { useLanguage } from '@/components/ui/language'
import { extraLanguage } from '@/lib/seo/languages'

import { legalStrings } from './strings'

// B-2.8 (PRD PUB-13, contract C7): the four lines every brand and watch page shows, as real HTML text: the estimate
// disclaimer, the written-quote line, the duties notice and the dealer line. Person B's watch page and Person A's brand
// pages render LegalNotice. The site layout renders LegalFooter, which carries the first three lines on every page.
// B-6.11 (PRD PUB-16): browser blocks (contract C15), so they take no language prop: they read the page's language with
// useLanguage() and take its words from ./strings (English when the language is unknown). The server still sends them
// as finished HTML text.

export function LegalNotice() {
  const t = legalStrings(useLanguage())
  return (
    <section aria-label={t.aboutPrices}>
      <p>{t.estimateDisclaimer}</p>
      <p>{t.writtenQuoteLine}</p>
      <p>{t.dutiesNotice}</p>
      <p>{t.dealerNotice}</p>
    </section>
  )
}

/**
 * The site footer: the first three lines, then the trust promises the owner has confirmed (AP-17). The site layout draws
 * it outside the page's own language block, so in another language it marks its own language and direction.
 */
export function LegalFooter() {
  const language = useLanguage()
  const t = legalStrings(language)
  const other = extraLanguage(language)
  return (
    <footer {...(other ? { lang: other.code, dir: other.dir } : {})}>
      <p>{t.estimateDisclaimer}</p>
      <p>{t.writtenQuoteLine}</p>
      <p>{t.dutiesNotice}</p>
      {t.trustPromises.length > 0 ? (
        <ul>
          {t.trustPromises.map((promise) => (
            <li key={promise}>{promise}</li>
          ))}
        </ul>
      ) : null}
    </footer>
  )
}

/** After a brand story that is not checked against a source (Person A's brand pages render it). */
export function UnverifiedMarker() {
  return <span>({legalStrings(useLanguage()).unverifiedMarker})</span>
}
