import Link from 'next/link'

import { compareHref, MAX_COMPARE, type ComparePick } from '@/domain/rules/compare'
import { PhotoCredit } from '@/features/legal'
import { specRows } from '@/features/watch-detail'
import { watchPath } from '@/lib/seo/paths'
import type { WatchPage } from '@/server/queries'

import { CompareLimitNote } from './CompareLimitNote'
import { CompareRemoveLink } from './CompareRemoveLink'
import { CompareSync } from './CompareSync'
import { CompareTray } from './CompareTray'
import { COMPARE_EMPTY_MESSAGE, COMPARE_ONE_MESSAGE, leftOut, NOT_STATED } from './copy'

export { MAX_COMPARE }

// B-6.9 (PRD PUB-14, contract C7): the compare block. Person A's compare route loads the chosen watches with
// getCompareWatches() and renders this; the name and props never change (B-1.4 stand-in). A server component: the
// table is real HTML text. Specs only, side by side: no price, no estimate and no "under retail" claim (prices stay
// blank until the owner approves them; claims need their own evidence), so a comparison can never set one watch's
// price against another's. At most three watches; a fourth is left out and the page says so.

const pickOf = (page: WatchPage): ComparePick => ({ brandHandle: page.brand.handle, handle: page.watch.handle })
const nameOf = (page: WatchPage) => `${page.brand.name} ${page.watch.title}`

/** Each watch once, in order. */
function distinct(watches: WatchPage[]): WatchPage[] {
  const seen = new Set<string>()
  return watches.filter((page) => {
    const key = `${page.brand.handle}/${page.watch.handle}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function Compare({ watches }: { watches: WatchPage[] }) {
  const all = distinct(watches)
  const shown = all.slice(0, MAX_COMPARE)
  const extra = all.length - shown.length

  if (shown.length === 0) {
    return (
      <section aria-label="Compare watches">
        <h1>Compare watches</h1>
        <p>{COMPARE_EMPTY_MESSAGE}</p>
        <CompareTray />
      </section>
    )
  }

  const picks = shown.map(pickOf)
  const rows = shown.map((page) => new Map(specRows(page.watch)))
  // Every spec that at least one watch has, in the watch page's order; a spec no watch has gets no row.
  const labels = specRows(shown[0].watch)
    .map(([label]) => label)
    .filter((label) => rows.some((row) => hasValue(row.get(label))))
  const photos = shown.map((page) => page.photos[0] ?? null)

  return (
    <section aria-label="Compare watches">
      <h1>Compare watches</h1>
      <CompareSync picks={picks} />
      {extra > 0 ? <p>{leftOut(extra)}</p> : <CompareLimitNote shown={picks} />}
      <table>
        <caption>Compare watches</caption>
        <thead>
          <tr>
            <th scope="col">Specification</th>
            {shown.map((page) => (
              <th key={`${page.brand.handle}/${page.watch.handle}`} scope="col">
                <Link href={watchPath(page.brand.handle, page.watch.handle)}>{nameOf(page)}</Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {photos.some((p) => p !== null) ? (
            <tr>
              <th scope="row">Photo</th>
              {shown.map((page, n) => {
                const p = photos[n]
                return (
                  <td key={`${page.brand.handle}/${page.watch.handle}`}>
                    {p ? (
                      <figure>
                        {/* The photo's own address on cdn.shopify.com, as on the watch page. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt={p.alt} style={{ maxWidth: '100%', height: 'auto' }} />
                        <figcaption>
                          <PhotoCredit credit={p.credit} sourceUrl={p.sourceUrl} watchHandle={page.watch.handle} />
                        </figcaption>
                      </figure>
                    ) : (
                      NOT_STATED
                    )}
                  </td>
                )
              })}
            </tr>
          ) : null}
          {labels.map((label) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {shown.map((page, n) => {
                const value = rows[n].get(label)
                return <td key={`${page.brand.handle}/${page.watch.handle}`}>{hasValue(value) ? value : NOT_STATED}</td>
              })}
            </tr>
          ))}
          <tr>
            <th scope="row">Change</th>
            {shown.map((page, n) => {
              const rest = picks.filter((_, m) => m !== n)
              return (
                <td key={`${page.brand.handle}/${page.watch.handle}`}>
                  <CompareRemoveLink href={compareHref(rest)} rest={rest} label={`Remove ${nameOf(page)} from the comparison`} />
                </td>
              )
            })}
          </tr>
        </tbody>
      </table>
      {shown.length === 1 ? <p>{COMPARE_ONE_MESSAGE}</p> : null}
    </section>
  )
}

const hasValue = (value: string | null | undefined): value is string => typeof value === 'string' && value !== ''
