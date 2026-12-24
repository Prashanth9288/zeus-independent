import { buildMarketNote, isModelCodeBrand, type Listing, type MarketNoteDraft } from '@/domain/market-note'

import {
  addDays,
  buildDailyQueue,
  DAILY_QUOTA,
  dayOf,
  LOOKUP_HISTORY_DAYS,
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

/** The tables the market job reads and writes. The real one is payloadMarketStore (store.ts). */
export type MarketStore = {
  activeWatches(): Promise<StoredWatch[]>
  /** Enquiry clicks per watch since the given time (ISO). */
  clickCounts(sinceIso: string): Promise<Map<number, number>>
  /** The lookup log from the given day on (YYYY-MM-DD). */
  pastLookups(sinceDay: string): Promise<LookupRow[]>
  saveNote(watchId: number, note: MarketNoteDraft): Promise<void>
  saveDates(watchId: number, dates: RefreshDates): Promise<void>
  saveLookup(row: LookupRow): Promise<void>
}

export type ResultLine = { watch: string; listings: Listing[] }
export type MarketResults = { lines: ResultLine[]; blocked: { watch: string; reason: string } | null }

export type ResultsSummary = {
  date: string
  /** Lookups run through the rules engine today. */
  looked: number
  notes: number
  nothingWritten: number
  /** Handles of lines that were not in today's queue (unknown, not due, already looked up, or after a block). */
  ignored: string[]
  blocked: boolean
}

/** Listings per line: far more than a dealer page shows, so a runaway collector is refused, not stored. */
export const MAX_LISTINGS_PER_LINE = 200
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
  if (!isText(url)) return fail(`${where}.url must be text`)
  if (!optionalText(reference) || !optionalText(modelKey) || !optionalText(seenOn)) return fail(`${where}: reference, modelKey and seenOn must be text or null`)
  if (!optionalNumber(shownRetailUsd)) return fail(`${where}.shownRetailUsd must be a number or null`)
  return { ok: true, value: { reference: reference ?? null, modelKey: modelKey ?? null, priceUsd, shownRetailUsd: shownRetailUsd ?? null, url, seenOn: seenOn ?? null } }
}

/** Checks a results delivery: { lines: [{ watch, listings: [...] }], blocked?: { watch, reason } | null }. */
export function readResults(body: unknown): Read<MarketResults> {
  if (!isObject(body)) return fail('The body must be an object.')
  const extra = onlyKeys(body, ['lines', 'blocked'])
  if (extra !== undefined) return fail(`Unknown field "${extra.slice(0, 40)}".`)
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
    blocked = { watch: b.watch, reason: b.reason }
  }
  return { ok: true, value: { lines, blocked } }
}

async function queueFor(store: MarketStore, today: string): Promise<{ queue: DailyQueue; watches: StoredWatch[] }> {
  const [watches, clicks, past] = await Promise.all([
    store.activeWatches(),
    store.clickCounts(`${addDays(today, -POPULAR_WINDOW_DAYS)}T00:00:00.000Z`),
    store.pastLookups(addDays(today, -LOOKUP_HISTORY_DAYS)),
  ])
  return { queue: buildDailyQueue({ watches, clicks, past, today }), watches }
}

/** Today's queue, for the collector. */
export async function planToday(store: MarketStore, today: string): Promise<DailyQueue> {
  return (await queueFor(store, today)).queue
}

/**
 * Writes one day's results. Only lines for watches in today's queue are used, so a second delivery of the same
 * results, or a line for a watch that is not due, changes nothing. A blocked line is logged once, at the watch
 * where the collector stopped; after it nothing more is taken that day.
 */
export async function recordResults(store: MarketStore, today: string, results: MarketResults): Promise<ResultsSummary> {
  const { queue, watches } = await queueFor(store, today)
  const inQueue = new Map(queue.items.map((item) => [item.watch, item]))
  const byId = new Map(watches.map((w) => [w.id, w]))
  const summary: ResultsSummary = { date: today, looked: 0, notes: 0, nothingWritten: 0, ignored: [], blocked: queue.blocked }

  for (const line of results.lines) {
    const item = inQueue.get(line.watch)
    const w = item ? byId.get(item.watchId) : undefined
    if (!item || !w) {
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
    // The note first, then the watch's days, then the log row: if a write fails, the lookup is not logged and the
    // watch is taken again (a note written twice on one day is harmless; a logged lookup without its note is not).
    if (note) await store.saveNote(w.id, note)
    await store.saveDates(w.id, nextDates(log.outcome, log.nextLookupOn, today))
    await store.saveLookup({ ...log, watchId: w.id, noteWritten: note !== null, reason: null })
    summary.looked += 1
    if (note) summary.notes += 1
    else summary.nothingWritten += 1
  }

  if (results.blocked) {
    const item = queue.blocked ? undefined : inQueue.get(results.blocked.watch)
    const w = item ? byId.get(item.watchId) : undefined
    if (item && w) {
      await store.saveLookup({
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
        reason: results.blocked.reason,
      })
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
