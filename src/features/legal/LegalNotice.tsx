import { DUTIES_NOTICE, ESTIMATE_DISCLAIMER, TRUST_PROMISES, UNVERIFIED_MARKER, WRITTEN_QUOTE_LINE } from './wording'

// B-2.8 (PRD PUB-13, contract C7): the three lines every brand and watch page shows, as real HTML text: the estimate
// disclaimer, the written-quote line and the duties notice. Person B's watch page renders LegalNotice; Person A's brand
// pages and the site layout render it, or LegalFooter, which carries the same lines in the page footer.

export function LegalNotice() {
  return (
    <section aria-label="About prices">
      <p>{ESTIMATE_DISCLAIMER}</p>
      <p>{WRITTEN_QUOTE_LINE}</p>
      <p>{DUTIES_NOTICE}</p>
    </section>
  )
}

/** The site footer: the same three lines, then the trust promises the owner has confirmed (none yet, AP-17). */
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
