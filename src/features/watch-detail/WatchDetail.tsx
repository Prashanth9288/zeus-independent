import Link from 'next/link'

import { mayHaveStockLink } from '@/domain/rules/brand-policy'
import { isWebLink } from '@/domain/rules/web-link'
import { underRetailLine } from '@/features/brand-gallery'
import { CurrencySwitcher, Money } from '@/features/currency-switcher'
import { EnquiryButtons, SellButton } from '@/features/enquiry'
import { LegalNotice, PhotoCredit, RETAIL_PRICE_LABEL, UNDATED_PRICE } from '@/features/legal'
import { watchPath } from '@/lib/seo/paths'
import type { BrandSummary, MarketNoteView, WatchDetailData, WatchPage } from '@/server/queries'

import { BASIS_WORDS, formatDay, MODEL_SCOPE_LABEL, POSITION_WORDS } from './copy'
import { OpenWatchTracker } from './OpenWatchTracker'
import { PHOTO_BOX, PHOTO_SIZES, watchPhotoSources } from './photo'
import { ValueChart } from './ValueChart'

// B-2.6 (PRD PUB-4, PUB-6, contract C7): the watch page. Person A's watch route calls getWatchPage() and renders this
// with its result (the name and props never change); the detail sheet (WatchSheet) shows the same thing over the
// brand page. A server component: the text is real HTML. zi_open_watch fires once per opening (OpenWatchTracker).

/** A page of our own store: https, no login details, on zeuskicks.com or one of its subdomains. */
function isStoreLink(value: string): boolean {
  try {
    const url = new URL(value)
    const host = url.hostname
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      (host === 'zeuskicks.com' || host.endsWith('.zeuskicks.com'))
    )
  } catch {
    return false
  }
}

/**
 * The brand's stock page in our store, only where the policy allows one (never Patek Philippe or Audemars Piguet,
 * R3), and only an address on our own store (isWebLink is for outside sources and refuses zeuskicks.com on purpose).
 */
export function stockLinkFor(brand: Pick<BrandSummary, 'handle' | 'stockUrl'>): string | null {
  const url = brand.stockUrl
  if (!url || !mayHaveStockLink(brand.handle) || !isStoreLink(url)) return null
  return url
}

export type Spec = [label: string, value: string | null]

/**
 * Every specification row in page order, with null for a fact we do not have. The watch page shows only the filled
 * rows (specs below); the compare table (B-6.9) uses all of them so the columns line up.
 */
export function specRows(w: WatchDetailData): Spec[] {
  const mm = (n: number | null) => (n === null ? null : `${n} mm`)
  const years =
    w.yearText ??
    (w.yearIntroduced !== null
      ? w.yearDiscontinued !== null
        ? `${w.yearIntroduced} to ${w.yearDiscontinued}`
        : `Since ${w.yearIntroduced}`
      : null)
  const rows: Spec[] = [
    ['Reference', w.reference],
    ['Case', w.caseText ?? w.caseMaterial],
    ['Diameter', mm(w.caseDiameterMm) ?? w.caseDiameterText],
    ['Thickness', mm(w.thicknessMm)],
    ['Dial', w.dialColour],
    ['Strap or bracelet', w.strap],
    ['Movement', w.movement],
    ['Calibre', w.calibre],
    ['Power reserve', w.powerReserveH === null ? null : `${w.powerReserveH} hours`],
    ['Water resistance', w.waterResistanceM === null ? null : `${w.waterResistanceM} m`],
    ['Complications', w.complications],
    ['Edition', w.limitedTo === null ? null : `Limited to ${w.limitedTo} ${w.limitedTo === 1 ? 'piece' : 'pieces'}`],
    ['Years', years],
  ]
  return rows
}

function specs(w: WatchDetailData): Spec[] {
  return specRows(w).filter(([, value]) => value !== null && value !== '')
}

const usable = (n: number | null): n is number => n !== null && Number.isFinite(n) && n >= 0

function EstimateLine({ note }: { note: MarketNoteView }) {
  const low = usable(note.lowUsd)
  const high = usable(note.highUsd)
  if (!low && !high) return null
  const day = formatDay(note.date)
  const sources = note.sources.filter(isWebLink)
  return (
    <p data-testid="estimate-line">
      Estimate:{' '}
      {low && high ? (
        <>
          <Money usd={note.lowUsd} /> to <Money usd={note.highUsd} />
        </>
      ) : low ? (
        <>
          from <Money usd={note.lowUsd} />
        </>
      ) : (
        <>
          up to <Money usd={note.highUsd} />
        </>
      )}
      {note.scope === 'model' ? ` ${MODEL_SCOPE_LABEL}` : null} (based on {BASIS_WORDS[note.basis]}
      {day ? `, ${day}` : null})
      {sources.map((url, n) => (
        <span key={`${n}-${url}`}>
          {' '}
          <a href={url} target="_blank" rel="noopener noreferrer nofollow">
            source {n + 1}
          </a>
        </span>
      ))}
    </p>
  )
}

export function WatchDetail({ page }: { page: WatchPage }) {
  const { brand, watch, photos, otherVersions } = page
  const note = page.marketNote ?? null
  const underRetail = underRetailLine(watch, brand)
  const stock = stockLinkFor(brand)
  const retailDay = watch.retailPriceAsOfText?.trim() || null
  return (
    <article>
      <OpenWatchTracker brand={brand.handle} watch={watch.handle} />
      <h1>
        {brand.name} {watch.title}
      </h1>
      {watch.subtitle ? <p>{watch.subtitle}</p> : null}

      {photos.map((p, n) => (
        <figure key={p.url}>
          {/* A plain img with resized copies from the Shopify CDN (photo.ts). The first photo is the page's main
              content and loads at once; the others wait until they come near the screen (B-2.10). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...watchPhotoSources(p.url)}
            alt={p.alt}
            sizes={PHOTO_SIZES}
            width={PHOTO_BOX.width}
            height={PHOTO_BOX.height}
            loading={n === 0 ? 'eager' : 'lazy'}
            fetchPriority={n === 0 ? 'high' : 'auto'}
            decoding="async"
            style={{ width: '100%', maxWidth: '42rem', height: 'auto', aspectRatio: '4 / 5', objectFit: p.fillFrame ? 'cover' : 'contain' }}
          />
          <figcaption>
            <PhotoCredit credit={p.credit} sourceUrl={p.sourceUrl} watchHandle={watch.handle} />
          </figcaption>
        </figure>
      ))}

      {underRetail ? <p data-testid="under-retail">{underRetail}</p> : null}

      <section aria-label="Price">
        <CurrencySwitcher />
        {note?.position ? <p data-testid="market-chip">{POSITION_WORDS[note.position]}</p> : null}
        {note ? <EstimateLine note={note} /> : null}
        {usable(watch.retailPriceUsd) ? (
          <p>
            Retail price: <Money usd={watch.retailPriceUsd} /> ({RETAIL_PRICE_LABEL}, {retailDay ? `as of ${retailDay}` : UNDATED_PRICE})
            {watch.retailSourceUrl && isWebLink(watch.retailSourceUrl) ? (
              <>
                {' '}
                <a href={watch.retailSourceUrl} target="_blank" rel="noopener noreferrer nofollow">
                  source
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        <ValueChart points={page.valueHistory ?? []} />
        <LegalNotice />
      </section>

      <EnquiryButtons watch={watch} />
      <SellButton watch={watch} />
      {stock ? (
        <p>
          <a href={stock}>See what {brand.name} has in store</a>
        </p>
      ) : null}

      <section aria-label="Details">
        <dl>
          {specs(watch).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {watch.description ? <p>{watch.description}</p> : null}
      </section>

      {otherVersions.length > 0 ? (
        <section aria-label="Other versions of this model">
          <h2>Other versions of this model</h2>
          <ul>
            {otherVersions.map((v) => (
              <li key={v.handle}>
                <Link href={watchPath(v.brandHandle, v.handle)}>
                  {v.title}
                  {v.reference ? ` (${v.reference})` : ''}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  )
}
