import { buildMarketNote, isModelCodeBrand, type Listing, type MarketNoteDraft } from '@/domain/market-note'

import {
  addDays,
  buildDailyQueue,
  DAILY_QUOTA,
  dayOf,
  LOOKUP_HISTORY_DAYS,
  lookupsOn,
  nextDates,
  POPULAR_WINDOW_DAYS,
  type DailyQueue,
  type LookupRow,
  type QueueWatch,
  type RefreshDates,
} from './schedule'

// B-5.2 (PRD PIPE-4): the collector's result lines in, the rules engine (B-5.1) run on each, the notes written with
// their sources, every lookup logged. The format of the lines is proposed to Person A for the collector (A-5.2) in
// team/contracts/data-model.md, "Market lookups (B-5.2)". A line is checked strictly: a collector that sends
// something else has a bug, and the whole delivery is refused rather than half-read.

/** A watch as the market job reads it: what the queue needs, plus the retail facts a one-listing note rests on. */
export type StoredWatch = QueueWatch & {
  retailUsd: number | null
  retailSourceUrl: string | null
  /** The day the retail price was checked, YYYY-MM-DD, or null. */
  retailCheckedOn: string | null
}

/** One lookup's writes: the note (if any), the watch's new refresh days (if any) and the log row. */
export type SavedLookup = { watchId: number; note: MarketNoteDraft | null; dates: RefreshDates | null; row: LookupRow }

/** The tables the market job reads and writes. The real one is payloadMarketStore (store.ts). */
export type MarketStore = {
  activeWatches(): Promise<StoredWatch[]>
  /** Enquiry clicks per watch since the given time (ISO). */
  clickCounts(sinceIso: string): Promise<Map<number, number>>
  /** The lookup log from the given day on (YYYY-MM-DD). The rejected links (dropped) may be left out. */
  pastLookups(sinceDay: string): Promise<LookupRow[]>
  /** All or nothing (one transaction): a lookup is never logged without its note, nor its watch moved on without
   *  its log row. */
  saveLookup(lookup: SavedLookup): Promise<void>
}

export type ResultLine = { watch: string; listings: Listing[] }
export type MarketResults = { lines: ResultLine[]; blocked: { watch: string; reason: string } | null }
/** A delivery from the daily job: the results and the day of the queue they answer (YYYY-MM-DD, UTC). */
export type MarketDelivery = MarketResults & { date: string }

export type ResultsSummary = {
  date: string
  /** Lookups run through the rules engine today. */
  looked: number
  notes: number
  nothingWritten: number
  /** Handles of lines that were not used: unknown, not live, not due, already looked up, past the day's quota, or
   *  after a block. */
  ignored: string[]
  /** Handles whose writes failed: nothing of theirs was saved, so they are taken again (the error is logged). */
  failed: string[]
  blocked: boolean
}

/** Listings per line: far more than a dealer page shows, so a runaway collector is refused, not stored. */
export const MAX_LISTINGS_PER_LINE = 200
/** No watch is listed above this; a higher price is a collector bug and the delivery is refused. */
export const MAX_LISTING_PRICE_USD = 100_000_000
/** A rejected link is kept in the log only this long: enough to find the listing, never a runaway string. */
export const MAX_STORED_LINK = 300
const MAX_TEXT = 2048

type Read<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): string | undefined => Object.keys(value).find((key) => !allowed.includes(key))
const isText = (value: unknown, max = MAX_TEXT): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
const optionalText = (value: unknown): value is string | null | undefined => value === undefined || value === null || isText(value)
const optionalNumber = (value: unknown): value is number | null | undefined => value === undefined || value === null || (typeof value === 'number' && Number.isFinite(value))

const LISTING_KEYS = ['reference', 'modelKey', 'priceUsd', 'shownRetailUsd', 'url', 'seenOn'] as const

function readListing(value: unknown, where: string): Read<Listing> {
  if (!isObject(value)) return fail(`${where} is not an object`)
  const extra = onlyKeys(value, LISTING_KEYS)
  if (extra !== undefined) return fail(`${where} has an unknown field "${extra.slice(0, 40)}"`)
  const { reference, modelKey, priceUsd, shownRetailUsd, url, seenOn } = value
  if (typeof priceUsd !== 'number' || !Number.isFinite(priceUsd)) return fail(`${where}.priceUsd must be a number`)
  if (priceUsd > MAX_LISTING_PRICE_USD) return fail(`${where}.priceUsd is above ${MAX_LISTING_PRICE_USD}`)
  if (!isText(url)) return fail(`${where}.url must be text`)
  if (!optionalText(reference) || !optionalText(modelKey) || !optionalText(seenOn)) return fail(`${where}: reference, modelKey and seenOn must be text or null`)
  if (!optionalNumber(shownRetailUsd)) return fail(`${where}.shownRetailUsd must be a number or null`)
  return { ok: true, value: { reference: reference ?? null, modelKey: modelKey ?? null, priceUsd, shownRetailUsd: shownRetailUsd ?? null, url, seenOn: seenOn ?? null } }
}

const isCalendarDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  try {
    return addDays(value, 0) === value
  } catch {
    return false
  }
}

/** Checks a delivery: { date, lines: [{ watch, listings: [...] }], blocked?: { watch, reason } | null }. */
export function readResults(body: unknown): Read<MarketDelivery> {
  if (!isObject(body)) return fail('The body must be an object.')
  const extra = onlyKeys(body, ['date', 'lines', 'blocked'])
  if (extra !== undefined) return fail(`Unknown field "${extra.slice(0, 40)}".`)
  if (!isCalendarDay(body.date)) return fail('date must be the queue\'s day, YYYY-MM-DD.')
  if (!Array.isArray(body.lines)) return fail('lines must be a list.')
  if (body.lines.length > DAILY_QUOTA) return fail(`At most ${DAILY_QUOTA} lines a day.`)

  const lines: ResultLine[] = []
  const handles = new Set<string>()
  for (const [n, line] of body.lines.entries()) {
    const where = `lines[${n}]`
    if (!isObject(line)) return fail(`${where} is not an object.`)
    const lineExtra = onlyKeys(line, ['watch', 'listings'])
    if (lineExtra !== undefined) return fail(`${where} has an unknown field "${lineExtra.slice(0, 40)}".`)
    if (!isText(line.watch, 200)) return fail(`${where}.watch must be the watch's handle.`)
    if (handles.has(line.watch)) return fail(`${where}: the watch "${line.watch}" is sent twice.`)
    handles.add(line.watch)
    if (!Array.isArray(line.listings)) return fail(`${where}.listings must be a list.`)
    if (line.listings.length > MAX_LISTINGS_PER_LINE) return fail(`${where}: at most ${MAX_LISTINGS_PER_LINE} listings.`)
    const listings: Listing[] = []
    for (const [m, listing] of line.listings.entries()) {
      const read = readListing(listing, `${where}.listings[${m}]`)
      if (!read.ok) return read
      listings.push(read.value)
    }
    lines.push({ watch: line.watch, listings })
  }

  let blocked: MarketResults['blocked'] = null
  if (body.blocked !== undefined && body.blocked !== null) {
    const b = body.blocked
    if (!isObject(b) || onlyKeys(b, ['watch', 'reason']) !== undefined || !isText(b.watch, 200) || !isText(b.reason, 500)) {
      return fail('blocked must be { watch, reason }.')
    }
    if (handles.has(b.watch)) return fail('blocked names a watch that also has a line.')
    blocked = { watch: b.watch, reason: b.reason }
  }
  return { ok: true, value: { date: body.date, lines, blocked } }
}

async function readTables(store: MarketStore, today: string) {
  const [watches, clicks, past] = await Promise.all([
    store.activeWatches(),
    store.clickCounts(`${addDays(today, -POPULAR_WINDOW_DAYS)}T00:00:00.000Z`),
    store.pastLookups(addDays(today, -LOOKUP_HISTORY_DAYS)),
  ])
  return { watches, clicks, past }
}

/** Today's queue, for the collector. */
export async function planToday(store: MarketStore, today: string): Promise<DailyQueue> {
  return buildDailyQueue({ ...(await readTables(store, today)), today })
}

const noteless = (w: StoredWatch, today: string, reason: string): LookupRow => ({
  date: today,
  watchId: w.id,
  brandHandle: w.brandHandle,
  reference: w.reference,
  modelKey: w.modelKey,
  scope: isModelCodeBrand(w.brandHandle) ? 'model' : 'reference',
  outcome: 'blocked',
  listingsFound: 0,
  listingsMatched: 0,
  listingsUsed: 0,
  dropped: [],
  nextLookupOn: null,
  noteWritten: false,
  reason,
})

/**
 * Writes one day's results. A line is used when its watch is due that day (whatever its place in the queue: clicks
 * that arrive while the collector runs do not drop it), up to what is left of the day's quota. So a second delivery
 * of the same results, or a line for a watch that is not due, changes nothing. Each lookup is saved on its own, all or
 * nothing; one that fails is named in the summary and taken again, and the lines after it are still written. A
 * blocked line is logged once, at the live watch where the collector stopped; after it nothing more is taken that day.
 */
export async function recordResults(store: MarketStore, today: string, results: MarketResults): Promise<ResultsSummary> {
  const { watches, clicks, past } = await readTables(store, today)
  const due = buildDailyQueue({ watches, clicks, past, today, quota: Number.POSITIVE_INFINITY })
  const inQueue = new Map(due.items.map((item) => [item.watch, item]))
  const byId = new Map(watches.map((w) => [w.id, w]))
  let left = Math.max(0, DAILY_QUOTA - lookupsOn(past, today))
  const summary: ResultsSummary = { date: today, looked: 0, notes: 0, nothingWritten: 0, ignored: [], failed: [], blocked: due.blocked }

  for (const line of results.lines) {
    const item = inQueue.get(line.watch)
    const w = item ? byId.get(item.watchId) : undefined
    if (!item || !w || left === 0) {
      summary.ignored.push(line.watch)
      continue
    }
    inQueue.delete(line.watch)
    const { note, log } = buildMarketNote({
      watch: {
        reference: w.reference,
        modelKey: w.modelKey,
        brandHandle: w.brandHandle,
        retailUsd: w.retailUsd,
        retailSourceUrl: w.retailSourceUrl,
        retailCheckedOn: w.retailCheckedOn,
      },
      listings: line.listings,
      today,
    })
    const row: LookupRow = {
      ...log,
      dropped: log.dropped.map((d) => ({ url: d.url.slice(0, MAX_STORED_LINK), reason: d.reason })),
      watchId: w.id,
      noteWritten: note !== null,
      reason: null,
    }
    try {
      await store.saveLookup({ watchId: w.id, note, dates: nextDates(log.outcome, log.nextLookupOn, today), row })
    } catch (error) {
      console.error(`[market] the lookup of ${w.handle} could not be saved; it is taken again`, error)
      summary.failed.push(line.watch)
      continue
    }
    left -= 1
    summary.looked += 1
    if (note) summary.notes += 1
    else summary.nothingWritten += 1
  }

  if (results.blocked) {
    const w = due.blocked ? undefined : watches.find((x) => x.handle === results.blocked?.watch)
    if (w) {
      try {
        await store.saveLookup({ watchId: w.id, note: null, dates: null, row: noteless(w, today, results.blocked.reason) })
      } catch (error) {
        console.error(`[market] the blocked run at ${w.handle} could not be saved`, error)
        summary.failed.push(results.blocked.watch)
      }
    } else {
      summary.ignored.push(results.blocked.watch)
    }
    summary.blocked = true
  }
  return summary
}

/** The retail checked-on day the rules engine needs, from the watch's stored "as of" text, when it is a full day. */
export function retailCheckedOn(asOfText: string | null | undefined): string | null {
  const day = dayOf(asOfText)
  return day !== null && typeof asOfText === 'string' && asOfText.trim() === day ? day : null
}
