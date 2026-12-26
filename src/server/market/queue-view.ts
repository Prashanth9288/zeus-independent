import type { Payload, TypedUser } from 'payload'

import { isModelCodeBrand } from '@/domain/market-note'

import {
  addDays,
  brandStates,
  buildDailyQueue,
  dayOf,
  LOOKUP_HISTORY_DAYS,
  POPULAR_WINDOW_DAYS,
  type LookupRow,
  type QueueItem,
  type QueueWatch,
} from './schedule'
import { payloadMarketStore } from './store'

// B-5.3 (PRD ADM-5): what the market-note queue screen shows. buildQueueView is pure; loadQueueView reads the tables.
//  - due: every live watch the daily job would take, in its own order (B-5.2's buildDailyQueue), today's 40 marked;
//  - failed: a live watch whose latest lookup ended without a note for a reason other than "no data" (a stop at a
//    human check only on its own day: it is about the run, not the watch);
//  - no data: a live watch waiting out its no-data wait (noDataUntil after today);
//  - exhausted brands: B-5.2's rule (two runs in a row with no new note), with the day they are looked up again;
//  - coverage by brand: each brand's live watches and how many have a market note;
//  - recent notes: the last 30 days' notes on live watches, which an editor may open and correct;
//  - cannot be looked up: a live watch with no reference (or no model code for a model-code brand), which the job
//    always skips.

/** Outcomes that ended without a note for a reason someone can act on ("no data" has its own list). */
export const FAILED_OUTCOMES: ReadonlySet<LookupRow['outcome']> = new Set([
  'blocked',
  'mixed_variants',
  'single_listing_no_retail',
  'retail_without_source',
  'retail_without_date',
  'no_reference',
])
export const RECENT_NOTE_DAYS = 30
export const MAX_RECENT_NOTES = 50

export type QueueViewWatch = QueueWatch & { title: string }
export type QueueViewNote = { id: number; watchId: number; lowUsd: number | null; highUsd: number | null; date: string; basis: string }

export type QueueViewInput = {
  /** Today, YYYY-MM-DD (UTC). */
  today: string
  brands: Array<{ handle: string; name: string }>
  watches: QueueViewWatch[]
  /** Enquiry clicks per watch over the last 30 days (the job's own order). */
  clicks: ReadonlyMap<number, number>
  /** The lookup log of the last 60 days. */
  past: LookupRow[]
  /** The recent notes (the loader reads the last 30 days, newest first). */
  notes: QueueViewNote[]
  /** Every watch that has at least one market note, for the coverage. */
  notedWatchIds: readonly number[]
}

export type QueueView = {
  blockedToday: { handle: string; title: string; reason: string | null } | null
  due: Array<{ watchId: number; handle: string; title: string; brand: string; due: QueueItem['due']; inTodaysRun: boolean }>
  failed: Array<{ watchId: number; handle: string; title: string; brand: string; date: string; outcome: string; reason: string | null }>
  noData: Array<{ watchId: number; handle: string; title: string; brand: string; until: string }>
  exhausted: Array<{ brand: string; name: string; lookAgainOn: string }>
  coverage: Array<{ brand: string; name: string; watches: number; withNote: number }>
  recentNotes: Array<{ id: number; watchId: number; title: string; lowUsd: number | null; highUsd: number | null; date: string; basis: string }>
  cannotLookUp: Array<{ watchId: number; handle: string; title: string; brand: string; missing: 'reference' | 'model code' }>
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function buildQueueView(input: QueueViewInput): QueueView {
  const { today } = input
  const live = input.watches.filter((w) => w.status === 'active')
  const byId = new Map(live.map((w) => [w.id, w]))
  const brandName = new Map(input.brands.map((b) => [b.handle, b.name]))
  const nameOf = (handle: string): string => brandName.get(handle) ?? handle

  // A run stopped at a human check empties the day's queue; the due list is still shown, with nothing in today's run.
  const blockedRow = input.past.find((r) => r.date === today && r.outcome === 'blocked')
  const blockedWatch = blockedRow ? input.watches.find((w) => w.id === blockedRow.watchId) : undefined
  const pastForDue = blockedRow ? input.past.filter((r) => !(r.date === today && r.outcome === 'blocked')) : input.past
  const allDue = buildDailyQueue({ watches: live, clicks: input.clicks, past: pastForDue, today, quota: Number.POSITIVE_INFINITY })
  const todays = blockedRow ? new Set<number>() : new Set(buildDailyQueue({ watches: live, clicks: input.clicks, past: input.past, today }).items.map((i) => i.watchId))

  const due = allDue.items.flatMap((item) => {
    const w = byId.get(item.watchId)
    return w ? [{ watchId: w.id, handle: w.handle, title: w.title, brand: nameOf(w.brandHandle), due: item.due, inTodaysRun: todays.has(w.id) }] : []
  })

  // The latest lookup of each watch. The log comes in no set order within a day, so on the same day a real lookup
  // beats a stop at a human check (both can exist for one watch: B-5.2 logs a stop at any live watch).
  const latest = new Map<number, LookupRow>()
  for (const r of input.past) {
    const seen = latest.get(r.watchId)
    const later = !seen || r.date > seen.date || (r.date === seen.date && (seen.outcome === 'blocked' || r.outcome !== 'blocked'))
    if (later) latest.set(r.watchId, r)
  }
  const failed = [...latest.values()]
    .filter((r) => FAILED_OUTCOMES.has(r.outcome) && byId.has(r.watchId) && (r.outcome !== 'blocked' || r.date === today))
    .map((r) => {
      const w = byId.get(r.watchId) as QueueViewWatch
      return { watchId: w.id, handle: w.handle, title: w.title, brand: nameOf(w.brandHandle), date: r.date, outcome: r.outcome, reason: r.reason }
    })
    .sort((a, b) => byText(b.date, a.date) || byText(a.title, b.title))

  const noData = live
    .flatMap((w) => {
      const until = dayOf(w.noDataUntil)
      return until !== null && until > today ? [{ watchId: w.id, handle: w.handle, title: w.title, brand: nameOf(w.brandHandle), until }] : []
    })
    .sort((a, b) => byText(a.until, b.until) || byText(a.title, b.title))

  const exhausted = [...brandStates(input.past)]
    .flatMap(([brand, state]) => (state.lookAgainOn !== null && state.lookAgainOn > today ? [{ brand, name: nameOf(brand), lookAgainOn: state.lookAgainOn }] : []))
    .sort((a, b) => byText(a.name, b.name))

  const noted = new Set(input.notedWatchIds)
  const perBrand = new Map<string, { watches: number; withNote: number }>()
  for (const w of live) {
    const c = perBrand.get(w.brandHandle) ?? { watches: 0, withNote: 0 }
    c.watches += 1
    if (noted.has(w.id)) c.withNote += 1
    perBrand.set(w.brandHandle, c)
  }
  const coverage = [...perBrand].map(([brand, c]) => ({ brand, name: nameOf(brand), ...c })).sort((a, b) => byText(a.name, b.name))

  const since = addDays(today, -RECENT_NOTE_DAYS)
  const recentNotes = input.notes
    .flatMap((n) => {
      const w = byId.get(n.watchId)
      const date = dayOf(n.date)
      return w && date !== null && date >= since ? [{ id: n.id, watchId: w.id, title: w.title, lowUsd: n.lowUsd, highUsd: n.highUsd, date, basis: n.basis }] : []
    })
    .sort((a, b) => byText(b.date, a.date) || b.id - a.id)
    .slice(0, MAX_RECENT_NOTES)

  const cannotLookUp = live
    .flatMap((w) => {
      const modelCode = isModelCodeBrand(w.brandHandle)
      const key = modelCode ? w.modelKey : w.reference
      if (typeof key === 'string' && key.trim() !== '') return []
      return [{ watchId: w.id, handle: w.handle, title: w.title, brand: nameOf(w.brandHandle), missing: modelCode ? ('model code' as const) : ('reference' as const) }]
    })
    .sort((a, b) => byText(a.brand, b.brand) || byText(a.title, b.title))

  return {
    cannotLookUp,
    blockedToday: blockedRow ? { handle: blockedWatch?.handle ?? String(blockedRow.watchId), title: blockedWatch?.title ?? String(blockedRow.watchId), reason: blockedRow.reason } : null,
    due,
    failed,
    noData,
    exhausted,
    coverage,
    recentNotes,
  }
}

type ViewPayload = Pick<Payload, 'find' | 'create' | 'update' | 'db'>

const idOf = (value: unknown): number | null => {
  if (typeof value === 'number') return value
  if (typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'number') return (value as { id: number }).id
  return null
}

/**
 * Reads the screen's tables. Watches, brands, notes and the lookup log are read as the signed-in person
 * (overrideAccess: false), so their own read rules apply. The enquiry counts that set the due order come from the
 * market job's own store: only a number per watch leaves the server, never a lead.
 */
export async function loadQueueView(payload: ViewPayload, user: TypedUser, today: string): Promise<QueueView> {
  const asPerson = { pagination: false, depth: 0, overrideAccess: false, user } as const
  const [watches, brands, notes, noted, clicks, past] = await Promise.all([
    payload.find({
      collection: 'watches',
      ...asPerson,
      where: { status: { equals: 'active' } },
      select: {
        handle: true, title: true, brand: true, status: true, reference: true, modelKey: true, nextMarketRefresh: true,
        nextRetailRefresh: true, noDataUntil: true,
      },
    }),
    payload.find({ collection: 'brands', ...asPerson, select: { handle: true, name: true } }),
    // Only the newest notes are shown; the coverage needs just which watches have a note.
    payload.find({
      collection: 'market-notes',
      depth: 0,
      overrideAccess: false,
      user,
      where: { date: { greater_than_equal: `${addDays(today, -RECENT_NOTE_DAYS)}T00:00:00.000Z` } },
      sort: '-date',
      limit: MAX_RECENT_NOTES,
      select: { watch: true, lowUsd: true, highUsd: true, date: true, basis: true },
    }),
    payload.find({ collection: 'market-notes', ...asPerson, select: { watch: true } }),
    payloadMarketStore(payload).clickCounts(`${addDays(today, -POPULAR_WINDOW_DAYS)}T00:00:00.000Z`),
    payload.find({
      collection: 'lookup-log',
      ...asPerson,
      where: { date: { greater_than_equal: `${addDays(today, -LOOKUP_HISTORY_DAYS)}T00:00:00.000Z` } },
      select: { date: true, watch: true, brandHandle: true, scope: true, outcome: true, noteWritten: true, reason: true },
    }),
  ])
  const handleOf = new Map(brands.docs.map((b) => [b.id, b.handle]))
  const viewWatches: QueueViewWatch[] = []
  for (const w of watches.docs) {
    const brandId = idOf(w.brand)
    const brandHandle = brandId === null ? undefined : handleOf.get(brandId)
    if (!brandHandle) continue
    viewWatches.push({
      id: w.id,
      handle: w.handle,
      title: w.title,
      brandHandle,
      status: w.status,
      reference: w.reference ?? null,
      modelKey: w.modelKey ?? null,
      nextMarketRefresh: w.nextMarketRefresh ?? null,
      nextRetailRefresh: w.nextRetailRefresh ?? null,
      noDataUntil: w.noDataUntil ?? null,
    })
  }
  const rows: LookupRow[] = []
  for (const r of past.docs) {
    const watchId = idOf(r.watch)
    const date = dayOf(r.date)
    if (watchId === null || date === null) continue
    rows.push({
      date, watchId, brandHandle: r.brandHandle, reference: null, modelKey: null, scope: r.scope, outcome: r.outcome,
      listingsFound: 0, listingsMatched: 0, listingsUsed: 0, dropped: [], nextLookupOn: null,
      noteWritten: r.noteWritten === true, reason: r.reason ?? null,
    })
  }
  const viewNotes: QueueViewNote[] = []
  for (const n of notes.docs) {
    const watchId = idOf(n.watch)
    if (watchId === null) continue
    viewNotes.push({ id: n.id, watchId, lowUsd: n.lowUsd ?? null, highUsd: n.highUsd ?? null, date: n.date, basis: n.basis })
  }
  return buildQueueView({
    today,
    brands: brands.docs.map((b) => ({ handle: b.handle, name: b.name })),
    watches: viewWatches,
    clicks,
    past: rows,
    notes: viewNotes,
    notedWatchIds: noted.docs.flatMap((n) => {
      const id = idOf(n.watch)
      return id === null ? [] : [id]
    }),
  })
}
