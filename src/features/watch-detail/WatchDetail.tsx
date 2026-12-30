import Link from 'next/link'

import { mayHaveStockLink } from '@/domain/rules/brand-policy'
import { isWebLink } from '@/domain/rules/web-link'
import { underRetailLine } from '@/features/brand-gallery'
import { CurrencySwitcher, Money } from '@/features/currency-switcher'
import { EnquiryButtons, SellButton } from '@/features/enquiry'
import { LegalNotice, LegalWords, PhotoCredit } from '@/features/legal'
import { watchPath } from '@/lib/seo/paths'
import type { BrandSummary, MarketNoteView, WatchDetailData, WatchPage } from '@/server/queries'

import { formatDay } from './copy'
import { OpenWatchTracker } from './OpenWatchTracker'
import { PHOTO_BOX, PHOTO_SIZES, watchPhotoSources } from './photo'
import { en, type WatchStrings, type WatchWordPath, type WordArg, watchWord } from './strings'
import { ValueChart } from './ValueChart'
import { EstimateBasis, WatchSection, WatchWords } from './WatchWords'

// B-2.6 (PRD PUB-4, PUB-6, contract C7): the watch page. Person A's watch route calls getWatchPage() and renders this
// with its result (the name and props never change); the detail sheet (WatchSheet) shows the same thing over the
// brand page. A server component: the text is real HTML. zi_open_watch fires once per opening (OpenWatchTracker).
// B-6.11 (PRD PUB-16): its words are in ./strings, one file per language, and are drawn by WatchWords and the legal
// blocks, which read the page's language (A-6.8); English when the page has none.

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

type SpecName = keyof WatchStrings['specs']
/** A row's value: a stored fact as it is, or one of our words with its figures ("72 hours"). */
type SpecValue = { text: string } | { word: WatchWordPath; args: WordArg[] }

/** Every specification row in page order, by name, with null for a fact we do not have. */
function specFacts(w: WatchDetailData): [SpecName, SpecValue | null][] {
  const text = (value: string | null): SpecValue | null => (value === null ? null : { text: value })
  const mm = (n: number | null): SpecValue | null => (n === null ? null : { word: 'mm', args: [n] })
  const years: SpecValue | null =
    text(w.yearText) ??
    (w.yearIntroduced !== null
      ? w.yearDiscontinued !== null
        ? { word: 'yearsFromTo', args: [w.yearIntroduced, w.yearDiscontinued] }
        : { word: 'yearsSince', args: [w.yearIntroduced] }
      : null)
  return [
    ['reference', text(w.reference)],
    ['case', text(w.caseText ?? w.caseMaterial)],
    ['diameter', mm(w.caseDiameterMm) ?? text(w.caseDiameterText)],
    ['thickness', mm(w.thicknessMm)],
    ['dial', text(w.dialColour)],
    ['strap', text(w.strap)],
    ['movement', text(w.movement)],
    ['calibre', text(w.calibre)],
    ['powerReserve', w.powerReserveH === null ? null : { word: 'hours', args: [w.powerReserveH] }],
    ['waterResistance', w.waterResistanceM === null ? null : { word: 'metres', args: [w.waterResistanceM] }],
    ['complications', text(w.complications)],
    ['edition', w.limitedTo === null ? null : { word: 'limitedTo', args: [w.limitedTo] }],
    ['years', years],
  ]
}

/**
 * Every specification row in page order, in English, with null for a fact we do not have. The watch page shows only
 * the filled rows (specs below, in the page's language); the compare table (B-6.9) uses all of them so the columns
 * line up.
 */
export function specRows(w: WatchDetailData): Spec[] {
  return specFacts(w).map(([name, value]) => [
    en.specs[name],
    value === null ? null : 'text' in value ? value.text : watchWord(en, value.word, value.args),
  ])
}

function specs(w: WatchDetailData): [SpecName, SpecValue][] {
  return specFacts(w).filter(
    (row): row is [SpecName, SpecValue] => row[1] !== null && !('text' in row[1] && row[1].text === ''),
  )
}

const usable = (n: number | null): n is number => n !== null && Number.isFinite(n) && n >= 0

/**
 * A market estimate is shown only with a date and a web source (guide 8.2), the same rule as the brand card
 * (MarketLines, A-2.4, PR #139): without both, the page shows neither the market chip nor the estimate line.
 */
function showsMarket(note: MarketNoteView | null): note is MarketNoteView {
  return note !== null && formatDay(note.date) !== null && note.sources.some(isWebLink)
}

function EstimateLine({ note }: { note: MarketNoteView }) {
  const low = usable(note.lowUsd)
  const high = usable(note.highUsd)
  if (!low && !high) return null
  const sources = note.sources.filter(isWebLink)
  return (
    <p data-testid="estimate-line">
      <WatchWords name="estimate" />{' '}
      {low && high ? (
        <>
          <WatchWords name="estimateRange.lead" />
          <Money usd={note.lowUsd} />
          <WatchWords name="estimateRange.between" />
          <Money usd={note.highUsd} />
          <WatchWords name="estimateRange.tail" />
        </>
      ) : low ? (
        <>
          <WatchWords name="estimateFrom.lead" />
          <Money usd={note.lowUsd} />
          <WatchWords name="estimateFrom.tail" />
        </>
      ) : (
        <>
          <WatchWords name="estimateUpTo.lead" />
          <Money usd={note.highUsd} />
          <WatchWords name="estimateUpTo.tail" />
        </>
      )}
      {note.scope === 'model' ? (
        <>
          {' '}
          <LegalWords name="modelScopeLabel" />
        </>
      ) : null}{' '}
      <EstimateBasis basis={note.basis} date={note.date} />
      {sources.map((url, n) => (
        <span key={`${n}-${url}`}>
          {' '}
          <a className="zi-link" href={url} target="_blank" rel="noopener noreferrer nofollow">
            <WatchWords name="sourceNumber" args={[n + 1]} />
          </a>
        </span>
      ))}
    </p>
  )
}

export function WatchDetail({ page }: { page: WatchPage }) {
  const { brand, watch, photos, otherVersions } = page
  const note = page.marketNote ?? null
  const market = showsMarket(note) ? note : null
  const underRetail = underRetailLine(watch, brand)
  const stock = stockLinkFor(brand)
  const retailDay = watch.retailPriceAsOfText?.trim() || null
  return (
    <article className="zi-container zi-stack">
      <OpenWatchTracker brand={brand.handle} watch={watch.handle} />
      <h1 className="zi-heading">
        {brand.name} {watch.title}
      </h1>
      {watch.subtitle ? <p>{watch.subtitle}</p> : null}

      {photos.map((p, n) => (
        <figure key={p.url} className="zi:m-0">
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

      {underRetail ? (
        <p data-testid="under-retail">
          <WatchWords name="underRetail" />
        </p>
      ) : null}

      <WatchSection name="priceSection">
        <CurrencySwitcher />
        {market?.position ? (
          <p data-testid="market-chip">
            <WatchWords name={`position.${market.position}`} />
          </p>
        ) : null}
        {market ? <EstimateLine note={market} /> : null}
        {usable(watch.retailPriceUsd) ? (
          <p>
            <WatchWords name="retailPrice" /> <Money usd={watch.retailPriceUsd} /> (
            <LegalWords name="retailPriceLabel" />
            <WatchWords name="comma" />
            {retailDay ? <WatchWords name="asOf" args={[retailDay]} /> : <LegalWords name="undatedPrice" />})
            {watch.retailSourceUrl && isWebLink(watch.retailSourceUrl) ? (
              <>
                {' '}
                <a className="zi-link" href={watch.retailSourceUrl} target="_blank" rel="noopener noreferrer nofollow">
                  <WatchWords name="source" />
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        <ValueChart points={page.valueHistory ?? []} />
        <LegalNotice />
      </WatchSection>

      <EnquiryButtons watch={watch} />
      <SellButton watch={watch} />
      {stock ? (
        <p>
          <a className="zi-link" href={stock}>
            <WatchWords name="seeInStore" args={[brand.name]} />
          </a>
        </p>
      ) : null}

      <WatchSection name="detailsSection">
        <dl className="zi:grid zi:gap-4 zi:sm:grid-cols-2">
          {specs(watch).map(([name, value]) => (
            <div key={name}>
              <dt className="zi-text-muted">
                <WatchWords name={`specs.${name}`} />
              </dt>
              <dd className="zi:m-0">
                {'text' in value ? value.text : <WatchWords name={value.word} args={value.args} />}
              </dd>
            </div>
          ))}
        </dl>
        {watch.description ? <p>{watch.description}</p> : null}
      </WatchSection>

      {otherVersions.length > 0 ? (
        <WatchSection name="otherVersions">
          <h2>
            <WatchWords name="otherVersions" />
          </h2>
          <ul>
            {otherVersions.map((v) => (
              <li key={v.handle}>
                <Link className="zi-link" href={watchPath(v.brandHandle, v.handle)}>
                  {v.title}
                  {v.reference ? ` (${v.reference})` : ''}
                </Link>
              </li>
            ))}
          </ul>
        </WatchSection>
      ) : null}
    </article>
  )
}
