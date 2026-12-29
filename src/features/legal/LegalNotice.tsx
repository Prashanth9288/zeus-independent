import { DEALER_NOTICE, DUTIES_NOTICE, ESTIMATE_DISCLAIMER, TRUST_PROMISES, UNVERIFIED_MARKER, WRITTEN_QUOTE_LINE } from './wording'

// B-2.8 (PRD PUB-13, contract C7): the four lines every brand and watch page shows, as real HTML text: the estimate
// disclaimer, the written-quote line, the duties notice and the dealer line. Person B's watch page and Person A's brand
// pages render LegalNotice. The site layout renders LegalFooter, which carries the first three lines on every page.

export function LegalNotice() {
  return (
    <section aria-label="About prices">
      <p>{ESTIMATE_DISCLAIMER}</p>
      <p>{WRITTEN_QUOTE_LINE}</p>
      <p>{DUTIES_NOTICE}</p>
      <p>{DEALER_NOTICE}</p>
    </section>
  )
}

/** The site footer: the first three lines, then the trust promises the owner has confirmed (AP-17). */
export function LegalFooter() {
  return (
    <footer>
      <p>{ESTIMATE_DISCLAIMER}</p>
      <p>{WRITTEN_QUOTE_LINE}</p>
      <p>{DUTIES_NOTICE}</p>
      {TRUST_PROMISES.length > 0 ? (
        <ul>
          {TRUST_PROMISES.map((promise) => (
            <li key={promise}>{promise}</li>
          ))}
        </ul>
      ) : null}
    </footer>
  )
}

/** After a brand story that is not checked against a source (Person A's brand pages render it). */
export function UnverifiedMarker() {
  return <span>({UNVERIFIED_MARKER})</span>
}
