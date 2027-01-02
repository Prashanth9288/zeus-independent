import Link from 'next/link'

import { mayHaveStockLink } from '@/domain/rules/brand-policy'
import { isWebLink } from '@/domain/rules/web-link'
import { underRetailLine } from '@/features/brand-gallery'
import { CurrencySwitcher, Money } from '@/features/currency-switcher'
import { EnquireButton, EnquiryOptions, SellButton } from '@/features/enquiry'
import { LegalNotice, RETAIL_PRICE_LABEL, UNDATED_PRICE } from '@/features/legal'
import { watchPath } from '@/lib/seo/paths'
import type { BrandSummary, MarketNoteView, WatchDetailData, WatchPage } from '@/server/queries'

import { Breadcrumb } from './Breadcrumb'
import { BASIS_WORDS, formatDay, MODEL_SCOPE_LABEL, POSITION_WORDS } from './copy'
import { OpenWatchTracker } from './OpenWatchTracker'
import { PhotoGallery } from './PhotoGallery'
import { statusLine } from './status'
import { ValueChart, valueChartPoints } from './ValueChart'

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
  const day = formatDay(note.date)
  const sources = note.sources.filter(isWebLink)
  return (
    <p className="zi-text" data-testid="estimate-line">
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
          <a className="zi-link" href={url} target="_blank" rel="noopener noreferrer nofollow">
            source {n + 1}
          </a>
        </span>
      ))}
    </p>
  )
}

// The layout follows the width of the page's own box, not of the screen, because the pop-up shows this same page in a
// narrow panel on a wide screen. Wide: photos and details on the left, and a panel on the right that stays in view.
// Narrow: one column. There the panel has no box of its own (zi:contents), so the enquiry button can stay at the bottom of
// the screen for the whole page and not only for the height of the panel. It is one link in both.
// The name of the watch comes first in the page, for a screen reader and a search engine, though a narrow page shows it
// under the photos. It has nothing to tab to, so the Tab key still goes in the order seen. The row of the photos' rest is
// the 1fr: only that row grows with them, and the panel stays close under the name.
const COLUMNS =
  'zi:flex zi:flex-col zi:gap-6 zi:@4xl:grid zi:@4xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] zi:@4xl:grid-rows-[auto_1fr_auto] zi:@4xl:gap-x-16'
const NAME = 'zi:flex zi:flex-col zi:gap-2 zi:@4xl:col-start-2 zi:@4xl:row-start-1'
const PHOTOS = 'zi:order-first zi:min-w-0 zi:@4xl:order-none zi:@4xl:col-start-1 zi:@4xl:row-span-2 zi:@4xl:row-start-1'
// On a screen lower than the panel, the panel scrolls by itself, so its last lines can always be reached (WCAG 2.4.11).
// The padding, taken back by the margins, leaves room for the focus ring, which a box that scrolls would cut off.
const PANEL =
  'zi:contents zi:@4xl:sticky zi:@4xl:top-0 zi:@4xl:-mx-2 zi:@4xl:-my-6 zi:@4xl:box-border zi:@4xl:flex zi:@4xl:max-h-svh zi:@4xl:flex-col zi:@4xl:gap-6 zi:@4xl:self-start zi:@4xl:overflow-y-auto zi:@4xl:px-2 zi:@4xl:py-6 zi:@4xl:col-start-2 zi:@4xl:row-span-2 zi:@4xl:row-start-2'
const BELOW_PHOTOS = 'zi:@4xl:row-start-3 zi:@4xl:mt-6'
const NO_PHOTOS = 'zi:@4xl:row-span-3 zi:@4xl:row-start-1'
// In the pop-up, "bottom" is measured inside the padding of its panel (.zi-sheet in site.css), and the page would show
// again under the button; the two negative steps take that padding back. A test compares them with the stylesheet.
const PINNED =
  'zi:sticky zi:bottom-0 zi:[.zi-sheet_&]:-bottom-4 zi:md:[.zi-sheet_&]:-bottom-6 zi:z-10 zi:order-last zi:grid zi:border-t zi:border-border zi:bg-background zi:pt-3 zi:pb-[max(0.75rem,env(safe-area-inset-bottom))] zi:@4xl:static zi:@4xl:order-none zi:@4xl:border-t-0 zi:@4xl:p-0'
// A control reached with the keyboard scrolls clear of the pinned button instead of under it.
const CLEAR_OF_PINNED = 'zi:[&_:is(a,button,select)]:scroll-mb-28'
const SECTION_TITLE = 'zi-heading zi:text-lg'

export function WatchDetail({ page }: { page: WatchPage }) {
  const { brand, watch, photos, otherVersions } = page
  const note = page.marketNote ?? null
  const market = showsMarket(note) ? note : null
  const underRetail = underRetailLine(watch, brand)
  const stock = stockLinkFor(brand)
  const retailDay = watch.retailPriceAsOfText?.trim() || null
  const status = statusLine(watch)
  const checked = watch.lastChecked ? formatDay(watch.lastChecked) : null
  const prices = page.valueHistory ?? []
  const rows = specs(watch)
  return (
    <article className={`zi-container zi-stack zi:@container zi:pt-6 ${CLEAR_OF_PINNED}`}>
      <OpenWatchTracker brand={brand.handle} watch={watch.handle} />
      <Breadcrumb brand={brand} title={watch.title} />

      <div className={COLUMNS}>
        <div className={NAME}>
          <h1 className="zi-heading zi:text-xl">
            {brand.name} {watch.title}
          </h1>
          {watch.subtitle ? <p className="zi-text">{watch.subtitle}</p> : null}
          {status ? (
            <p className="zi-text" data-testid="watch-status">
              {status}
            </p>
          ) : null}
          {checked ? (
            <p className="zi-text-muted zi:m-0 zi:text-sm" data-testid="last-checked">
              Details last checked {checked}
            </p>
          ) : null}
        </div>

        {photos.length > 0 ? (
          <div className={PHOTOS}>
            {/* The key starts the strip again at the first photo when an open pop-up switches to another watch. */}
            <PhotoGallery key={watch.handle} photos={photos} title={watch.title} watchHandle={watch.handle} />
          </div>
        ) : null}

        <div className={PANEL}>
          <section aria-label="Price" className="zi:flex zi:flex-col zi:gap-2">
            {underRetail ? (
              <p className="zi-text" data-testid="under-retail">
                {underRetail}
              </p>
            ) : null}
            {market?.position ? (
              <p className="zi-text" data-testid="market-chip">
                {POSITION_WORDS[market.position]}
              </p>
            ) : null}
            {market ? <EstimateLine note={market} /> : null}
            {usable(watch.retailPriceUsd) ? (
              <p className="zi-text">
                Retail price: <Money usd={watch.retailPriceUsd} /> ({RETAIL_PRICE_LABEL},{' '}
                {retailDay ? `as of ${retailDay}` : UNDATED_PRICE})
                {watch.retailSourceUrl && isWebLink(watch.retailSourceUrl) ? (
                  <>
                    {' '}
                    <a className="zi-link" href={watch.retailSourceUrl} target="_blank" rel="noopener noreferrer nofollow">
                      source
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
            <CurrencySwitcher />
          </section>

          <div className={PINNED}>
            <EnquireButton watch={watch} />
          </div>
          <div className="zi:flex zi:flex-wrap zi:gap-3">
            <EnquiryOptions watch={watch} />
            <SellButton watch={watch} />
          </div>
          {stock ? (
            <p className="zi-text">
              <a className="zi-link" href={stock}>
                See what {brand.name} has in store
              </a>
            </p>
          ) : null}

          <div className="zi-text-muted zi:text-sm zi:[&_p]:m-0 zi:[&_p+p]:mt-2">
            <LegalNotice />
          </div>
        </div>

        <div
          className={`zi:flex zi:min-w-0 zi:flex-col zi:gap-12 zi:@4xl:col-start-1 ${photos.length > 0 ? BELOW_PHOTOS : NO_PHOTOS}`}
        >
          {rows.length > 0 || watch.description ? (
            <section aria-label="Details" className="zi:flex zi:flex-col zi:gap-4">
              <h2 className={SECTION_TITLE}>Details</h2>
              {watch.description ? <p className="zi-text zi:max-w-prose">{watch.description}</p> : null}
              {rows.length > 0 ? (
                <dl className="zi:m-0 zi:grid zi:gap-4 zi:sm:grid-cols-2">
                  {rows.map(([label, value]) => (
                    <div key={label} className="zi:border-t zi:border-border zi:pt-3">
                      <dt className="zi-text-muted zi:text-sm">{label}</dt>
                      <dd className="zi:m-0">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </section>
          ) : null}

          {valueChartPoints(prices).length > 0 ? (
            <section aria-label="Yearly prices" className="zi:flex zi:flex-col zi:gap-4 zi:[&_figure]:m-0">
              <h2 className={SECTION_TITLE}>Yearly prices</h2>
              <ValueChart points={prices} />
            </section>
          ) : null}

          {otherVersions.length > 0 ? (
            <section aria-label="Other versions of this model" className="zi:flex zi:flex-col zi:gap-4">
              <h2 className={SECTION_TITLE}>Other versions of this model</h2>
              <ul className="zi:m-0 zi:flex zi:list-none zi:flex-col zi:gap-2 zi:p-0">
                {otherVersions.map((v) => (
                  <li key={v.handle}>
                    <Link className="zi-link" href={watchPath(v.brandHandle, v.handle)}>
                      {v.title}
                      {v.reference ? ` (${v.reference})` : ''}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </article>
  )
}
