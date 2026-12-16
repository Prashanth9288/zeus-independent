import { calendarDay } from '../rules/estimate'
import { isWebLink } from '../rules/web-link'
import type {
  DropReason,
  Listing,
  LookupLog,
  LookupOutcome,
  MarketNoteDraft,
  MarketNoteInput,
  MarketNoteResult,
  NoteScope,
  Position,
} from './types'

// PIPE-5: the market-note rules of PRD 8.3 as tested code. Pure: no I/O, no clock (the day comes in).

/** Rule 2: from this many listings on, the single lowest and single highest are dropped. */
export const MIN_LISTINGS_TO_TRIM = 5

/** Rule 3: the median more than this many percent over retail is 'above', more than this under is 'below'. */
export const POSITION_BAND_PERCENT = 10

/**
 * Rule 5 (ruling; the PRD gives an example, 412,000 to 2.1 million USD, but no number): when the highest price
 * the range would use is more than this many times the lowest, the listings are taken to be mixed variants and
 * nothing is written. Judged on the listings the range uses, so a single stray outlier among five or more is
 * trimmed by rule 2 first; exactly 3 times is still one watch.
 */
export const MIXED_VARIANT_RATIO = 3

/**
 * Rule 1 (ruling): a listing's shown retail 'differs' from the watch's retail when it is more than this many
 * percent away. Shown retail prices arrive converted to USD, so an exact match would drop the same watch.
 */
export const SHOWN_RETAIL_TOLERANCE_PERCENT = 2

/**
 * Rule 1 (ruling): a listing under this many USD is junk for this catalogue and is dropped as 'bad_price', so no
 * range end can round to 0 (checkEstimate refuses an amount of 0).
 */
export const MIN_LISTING_USD = 100

/** Rule 7: a 'no data' lookup is not retried for this many days. */
export const NO_DATA_RETRY_DAYS = 30

/** Rule 6: brands whose watches are known by model code, not reference (brand handles). */
export const MODEL_CODE_BRANDS: readonly string[] = ['f-p-journe']

/** Rule 6: how a model-scope note is labelled on the page. */
export const MODEL_SCOPE_LABEL = 'for this model in all versions'

const ONE_DAY_MS = 24 * 60 * 60 * 1000
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/

export function isModelCodeBrand(brandHandle: string): boolean {
  return MODEL_CODE_BRANDS.includes(brandHandle.trim().toLowerCase())
}

/** Nearest 100 USD; exactly 50 rounds up. */
export function roundToHundred(usd: number): number {
  return Math.round(usd / 100) * 100
}

export function medianOf(prices: readonly number[]): number {
  const sorted = [...prices].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Rule 3: exactly 10% over or under is still 'around'. */
export function positionAgainstRetail(medianUsd: number, retailUsd: number): Position {
  // Compared in whole percent, so 110,000 against 100,000 is exactly 10% and not a rounding error over it.
  if ((medianUsd - retailUsd) * 100 > retailUsd * POSITION_BAND_PERCENT) return 'above'
  if ((retailUsd - medianUsd) * 100 > retailUsd * POSITION_BAND_PERCENT) return 'below'
  return 'around'
}

/**
 * Rule 2, the range rule (AP-34: PRD 8.3 or the engineering review's percentile version). Swapping the rule is
 * a change to this one function. With MIN_LISTINGS_TO_TRIM or more listings the single lowest and single highest
 * are dropped; the range is the rest, low to high, each end rounded to the nearest 100 USD.
 * `used` are the listings the range rests on (they become the note's sources), lowest price first.
 */
export function applyRangeRule<T extends { priceUsd: number }>(
  listings: readonly T[],
): { used: T[]; lowUsd: number; highUsd: number } {
  if (listings.length === 0) throw new RangeError('the range rule needs at least one listing')
  const sorted = [...listings].sort((a, b) => a.priceUsd - b.priceUsd)
  const used = sorted.length >= MIN_LISTINGS_TO_TRIM ? sorted.slice(1, -1) : sorted
  return {
    used,
    lowUsd: roundToHundred(used[0].priceUsd),
    highUsd: roundToHundred(used[used.length - 1].priceUsd),
  }
}

/** Reference and model codes are compared on letters and digits only: '5711-1a 010' is '5711/1A-010'. */
const code = (value: string | null | undefined): string =>
  typeof value === 'string' ? value.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '') : ''

const isHttpsWebLink = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^https:\/\//i.test(value) && isWebLink(value)

const isAmount = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** A YYYY-MM-DD calendar day not after `todayDay`, as midnight UTC; null otherwise. */
const dayNotAfter = (value: string | null | undefined, todayDay: number): number | null => {
  const day = typeof value === 'string' && CALENDAR_DAY.test(value) ? calendarDay(value) : null
  return day !== null && day <= todayDay ? day : null
}

const addDays = (day: number, days: number): string =>
  new Date(day + days * ONE_DAY_MS).toISOString().slice(0, 10)

/**
 * Builds the market note for one watch from the listings found for it, and the log entry of the lookup.
 * Every call gives a log entry, including 'no data'; `note` is null whenever nothing may be written.
 */
export function buildMarketNote(input: MarketNoteInput): MarketNoteResult {
  const { watch, listings, today } = input
  const parsedToday = CALENDAR_DAY.test(today) ? calendarDay(today) : null
  if (parsedToday === null)
    throw new RangeError(`today must be a calendar day YYYY-MM-DD, got "${today}"`)
  const todayDay: number = parsedToday

  const scope: NoteScope = isModelCodeBrand(watch.brandHandle) ? 'model' : 'reference'
  // Rule 6: a model-scope note covers every version, so one version's retail is neither a filter nor a yardstick.
  const retailUsd = scope === 'reference' && isAmount(watch.retailUsd) ? watch.retailUsd : null
  const dropped: LookupLog['dropped'] = []
  const finish = (
    outcome: LookupOutcome,
    matchedCount: number,
    used: number = 0,
    note: MarketNoteDraft | null = null,
  ): MarketNoteResult => ({
    note,
    log: {
      date: today,
      brandHandle: watch.brandHandle,
      reference: watch.reference,
      modelKey: watch.modelKey,
      scope,
      outcome,
      listingsFound: listings.length,
      listingsMatched: matchedCount,
      listingsUsed: used,
      dropped,
      nextLookupOn: outcome === 'no_data' ? addDays(todayDay, NO_DATA_RETRY_DAYS) : null,
    },
  })

  const watchModel = code(watch.modelKey)
  const watchReference = code(watch.reference)
  // A reference note needs the reference; a model-scope note needs the model key.
  if (scope === 'reference' ? watchReference === '' : watchModel === '')
    return finish('no_reference', 0)

  // Rule 1: only listings of this watch, each with a link someone can open.
  const seen = new Set<string>()
  const matched: Listing[] = []
  for (const listing of listings) {
    const reason = dropReason(listing)
    if (reason) dropped.push({ url: listing.url, reason })
    else matched.push(listing)
  }

  function dropReason(listing: Listing): DropReason | null {
    if (!isHttpsWebLink(listing.url)) return 'not_web_link'
    if (!isAmount(listing.priceUsd) || listing.priceUsd < MIN_LISTING_USD) return 'bad_price'
    if (listing.seenOn != null) {
      // A missing seen-on day is kept; one that is given must be a real day, and the lookup day itself is fine.
      const seenDay = calendarDay(listing.seenOn)
      if (seenDay === null || seenDay > todayDay) return 'bad_seen_on'
    }
    if (seen.has(listing.url)) return 'duplicate_link'
    seen.add(listing.url)
    const listingModel = code(listing.modelKey)
    if (scope === 'model') {
      if (listingModel !== watchModel) return 'model_mismatch'
    } else {
      // The model key is an optional grouping key: compared only when both sides have one.
      if (watchModel !== '' && listingModel !== '' && listingModel !== watchModel)
        return 'model_mismatch'
      if (code(listing.reference) !== watchReference) return 'reference_mismatch'
    }
    const shown = listing.shownRetailUsd
    if (retailUsd !== null && isAmount(shown)) {
      if (Math.abs(shown - retailUsd) * 100 > retailUsd * SHOWN_RETAIL_TOLERANCE_PERCENT)
        return 'retail_differs'
    }
    return null
  }

  if (matched.length === 0) return finish('no_data', 0)

  // Rule 4: one listing shows the brand's retail price only, with its own source and the day it was checked.
  // The note rests on the brand's price, not on the listing, so listingsUsed is 0.
  if (matched.length === 1) {
    if (retailUsd === null) return finish('single_listing_no_retail', 1)
    if (!isHttpsWebLink(watch.retailSourceUrl)) return finish('retail_without_source', 1)
    const retailCheckedOn = watch.retailCheckedOn
    if (typeof retailCheckedOn !== 'string' || dayNotAfter(retailCheckedOn, todayDay) === null)
      return finish('retail_without_date', 1)
    return finish('retail_only', 1, 0, {
      lowUsd: retailUsd,
      highUsd: retailUsd,
      date: retailCheckedOn,
      basis: 'brand_list_price',
      sources: [watch.retailSourceUrl],
      dataPoints: 1,
      scope,
    })
  }

  const range = applyRangeRule(matched)
  // The listings rule 2 trimmed are logged as dropped, lowest first.
  matched
    .filter((listing) => !range.used.includes(listing))
    .sort((a, b) => a.priceUsd - b.priceUsd)
    .forEach((listing) => dropped.push({ url: listing.url, reason: 'trimmed_extreme' }))
  const prices = range.used.map((listing) => listing.priceUsd)
  // Rule 5: wildly disagreeing prices mean mixed variants; write nothing.
  if (prices[prices.length - 1] > prices[0] * MIXED_VARIANT_RATIO)
    return finish('mixed_variants', matched.length)

  const note: MarketNoteDraft = {
    lowUsd: range.lowUsd,
    highUsd: range.highUsd,
    date: today,
    basis: 'dealer_listings',
    sources: range.used.map((listing) => listing.url),
    dataPoints: range.used.length,
    scope,
  }
  // Rule 3 (and rule 4: no retail, no position). The median is of the unrounded prices the range uses.
  if (retailUsd !== null) note.position = positionAgainstRetail(medianOf(prices), retailUsd)
  return finish('range', matched.length, range.used.length, note)
}
