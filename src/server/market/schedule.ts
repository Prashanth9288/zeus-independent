import { isModelCodeBrand, type LookupOutcome, type NoteScope } from '@/domain/market-note'

// B-5.2 (PRD PIPE-4, R7): which watches the daily market lookup takes, in which order, and when each is due again.
// Pure functions: no database, no clock. The day is a calendar day YYYY-MM-DD (UTC) given by the caller.
// The numbers are settings the owner may change under AP-34; each change is one reviewed line here.

/** About 40 lookups a day (R7). */
export const DAILY_QUOTA = 40
/** Popular means the most enquiry clicks in the last 30 days (leads table). */
export const POPULAR_WINDOW_DAYS = 30
/** A dealer-listing range is looked up again after 30 days (ruling: no document gives a number; AP-34). */
export const MARKET_REFRESH_DAYS = 30
/** A retail note is refreshed every two months (R7). */
export const RETAIL_REFRESH_DAYS = 60
/** Two runs in a row with no new note mark a brand exhausted ... */
export const EXHAUSTED_AFTER_EMPTY_RUNS = 2
/** ... and it is then skipped for the next 7 days, or until a lookup adds a note for it. */
export const EXHAUSTED_SKIP_DAYS = 7
/** How far back the queue reads the lookup log (covers the skip and the no-data wait with room to spare). */
export const LOOKUP_HISTORY_DAYS = 60

export type LookupOutcomeOrBlocked = LookupOutcome | 'blocked'

/** One row of the lookup log (the lookup-log table). */
export type LookupRow = {
  /** The day of the run, YYYY-MM-DD. */
  date: string
  watchId: number
  brandHandle: string
  reference: string | null
  modelKey: string | null
  scope: NoteScope
  /** What the rules engine decided, or 'blocked' where the collector met a human check and stopped. */
  outcome: LookupOutcomeOrBlocked
  listingsFound: number
  listingsMatched: number
  listingsUsed: number
  dropped: Array<{ url: string; reason: string }>
  nextLookupOn: string | null
  noteWritten: boolean
  /** Why a run was blocked, as the collector said it. */
  reason: string | null
}

export type QueueWatch = {
  id: number
  handle: string
  brandHandle: string
  status: string
  reference: string | null
  modelKey: string | null
  nextMarketRefresh?: string | null
  nextRetailRefresh?: string | null
  noDataUntil?: string | null
}

export type QueueItem = {
  watchId: number
  /** The watch's handle: the collector sends it back on its result line. */
  watch: string
  brand: string
  reference: string | null
  modelKey: string | null
  /** new: never looked up; market: the market refresh day (or the end of a no-data wait) has come; retail: the
   *  retail refresh day has come. */
  due: 'new' | 'market' | 'retail'
}

export type DailyQueue = {
  items: QueueItem[]
  /** A run today met a human check: nothing more is looked up until tomorrow. */
  blocked: boolean
  /** Brands skipped today because they are exhausted. */
  exhausted: string[]
}

export type BrandState = {
  /** Empty runs in a row since the last note or the last skip. */
  emptyRuns: number
  /** The first day an exhausted brand may be looked up again; null when it is not exhausted. */
  lookAgainOn: string | null
}

export type RefreshDates = {
  nextMarketRefresh?: string | null
  nextRetailRefresh?: string | null
  noDataUntil?: string | null
}

const DAY = /^\d{4}-\d{2}-\d{2}/

/** The calendar day of a stored date ('2027-03-10T00:00:00.000Z' or '2027-03-10'); null when there is none. */
export function dayOf(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const match = DAY.exec(value)
  return match ? match[0] : null
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) throw new RangeError(`not a calendar day: "${day}"`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const hasText = (value: string | null): boolean => typeof value === 'string' && value.trim() !== ''

/** Lookups (blocked rows left out) already made on the given day: they count against that day's quota. */
export function lookupsOn(past: readonly LookupRow[], day: string): number {
  return past.filter((row) => row.date === day && row.outcome !== 'blocked').length
}

/** Walks each brand's runs in day order: two empty runs in a row start a skip; a run with a note ends it. */
export function brandStates(past: readonly LookupRow[]): Map<string, BrandState> {
  const runs = new Map<string, Map<string, boolean>>()
  for (const row of past) {
    if (row.outcome === 'blocked') continue
    const byDay = runs.get(row.brandHandle) ?? new Map<string, boolean>()
    byDay.set(row.date, (byDay.get(row.date) ?? false) || row.noteWritten)
    runs.set(row.brandHandle, byDay)
  }
  const states = new Map<string, BrandState>()
  for (const [brand, byDay] of runs) {
    const state: BrandState = { emptyRuns: 0, lookAgainOn: null }
    for (const day of [...byDay.keys()].sort()) {
      if (byDay.get(day)) {
        state.emptyRuns = 0
        state.lookAgainOn = null
        continue
      }
      state.emptyRuns += 1
      if (state.emptyRuns >= EXHAUSTED_AFTER_EMPTY_RUNS) {
        state.emptyRuns = 0
        state.lookAgainOn = addDays(day, EXHAUSTED_SKIP_DAYS + 1)
      }
    }
    states.set(brand, state)
  }
  return states
}

type Candidate = { item: QueueItem; clicks: number; dueOn: string }

export function buildDailyQueue(input: {
  watches: readonly QueueWatch[]
  clicks: ReadonlyMap<number, number>
  past: readonly LookupRow[]
  today: string
  quota?: number
}): DailyQueue {
  const { watches, clicks, past, today, quota = DAILY_QUOTA } = input
  const todays = past.filter((row) => row.date === today)
  if (todays.some((row) => row.outcome === 'blocked')) return { items: [], blocked: true, exhausted: [] }
  // A second run the same day gets only what is left of the day's quota.
  const left = Math.max(0, quota - lookupsOn(past, today))

  const lookedUpToday = new Set(todays.map((row) => row.watchId))
  const states = brandStates(past)
  const skipped = new Set<string>()
  const candidates: Candidate[] = []
  for (const w of watches) {
    if (w.status !== 'active' || lookedUpToday.has(w.id)) continue
    if (!hasText(isModelCodeBrand(w.brandHandle) ? w.modelKey : w.reference)) continue
    const noData = dayOf(w.noDataUntil)
    if (noData !== null && noData > today) continue
    const market = dayOf(w.nextMarketRefresh)
    const retail = dayOf(w.nextRetailRefresh)
    let due: QueueItem['due']
    let dueOn: string
    if (market === null && retail === null) {
      // Never looked up, or the last lookup found no data: then the end of the wait is its due day.
      due = noData === null ? 'new' : 'market'
      dueOn = noData ?? ''
    } else if (retail !== null && (market === null || retail < market)) {
      due = 'retail'
      dueOn = retail
    } else {
      due = 'market'
      dueOn = market as string
    }
    if (dueOn > today) continue
    const lookAgainOn = states.get(w.brandHandle)?.lookAgainOn ?? null
    if (lookAgainOn !== null && lookAgainOn > today) {
      skipped.add(w.brandHandle)
      continue
    }
    candidates.push({
      item: { watchId: w.id, watch: w.handle, brand: w.brandHandle, reference: w.reference, modelKey: w.modelKey, due },
      clicks: clicks.get(w.id) ?? 0,
      dueOn,
    })
  }
  candidates.sort(
    (a, b) =>
      b.clicks - a.clicks ||
      (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0) ||
      (a.item.watch < b.item.watch ? -1 : a.item.watch > b.item.watch ? 1 : 0),
  )
  return { items: candidates.slice(0, left).map((c) => c.item), blocked: false, exhausted: [...skipped].sort() }
}

/** The refresh days a watch gets after a lookup. Only the days given change; the rest are kept. */
export function nextDates(outcome: LookupOutcome, nextLookupOn: string | null, today: string): RefreshDates {
  switch (outcome) {
    case 'range':
      return { nextMarketRefresh: addDays(today, MARKET_REFRESH_DAYS), nextRetailRefresh: null, noDataUntil: null }
    case 'retail_only':
      return { nextMarketRefresh: null, nextRetailRefresh: addDays(today, RETAIL_REFRESH_DAYS), noDataUntil: null }
    case 'no_data':
      return { noDataUntil: nextLookupOn }
    default:
      // Nothing written: the old note stays, and the watch waits the market refresh time rather than coming back
      // tomorrow and taking a lookup from another watch.
      return { nextMarketRefresh: addDays(today, MARKET_REFRESH_DAYS) }
  }
}
