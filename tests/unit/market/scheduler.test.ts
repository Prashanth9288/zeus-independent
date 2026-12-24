import { describe, expect, it, vi } from 'vitest'

import type { Listing } from '@/domain/market-note'
import {
  addDays,
  brandStates,
  buildDailyQueue,
  DAILY_QUOTA,
  MARKET_REFRESH_DAYS,
  MAX_LISTING_PRICE_USD,
  nextDates,
  planToday,
  readResults,
  recordResults,
  RETAIL_REFRESH_DAYS,
  type LookupRow,
  type MarketStore,
  type QueueWatch,
  type StoredWatch,
} from '@/server/market'

// B-5.2 (PRD PIPE-4, R7): the daily market-note queue and writer. About 40 lookups a day, popular watches first;
// a no-data watch waits 30 days; a brand with two empty runs in a row is skipped for the next 7 days, or until a
// lookup adds a note; a blocked run is recorded and not retried the same day. Every lookup is logged.

const TODAY = '2027-03-10'

const watch = (n: number, over: Partial<QueueWatch> = {}): QueueWatch => ({
  id: n,
  handle: `w-${n}`,
  brandHandle: 'atelier-a',
  status: 'active',
  reference: `REF-${n}`,
  modelKey: null,
  nextMarketRefresh: null,
  nextRetailRefresh: null,
  noDataUntil: null,
  ...over,
})

const row = (over: Partial<LookupRow>): LookupRow => ({
  date: TODAY,
  watchId: 1,
  brandHandle: 'atelier-a',
  reference: 'REF-1',
  modelKey: null,
  scope: 'reference',
  outcome: 'no_data',
  listingsFound: 0,
  listingsMatched: 0,
  listingsUsed: 0,
  dropped: [],
  nextLookupOn: null,
  noteWritten: false,
  reason: null,
  ...over,
})

const queue = (watches: QueueWatch[], extra: Partial<Parameters<typeof buildDailyQueue>[0]> = {}) =>
  buildDailyQueue({ watches, clicks: new Map(), past: [], today: TODAY, ...extra })

describe('the daily queue', () => {
  it('holds only live watches that have something to match listings against', () => {
    const result = queue([watch(1), watch(2, { status: 'draft' }), watch(3, { status: 'archived' }), watch(4, { reference: null }), watch(5, { reference: '  ' })])
    expect(result.items.map((i) => i.watch)).toEqual(['w-1'])
  })

  it('a model-code brand is matched by its model key, not its reference', () => {
    const result = queue([
      watch(1, { brandHandle: 'f-p-journe', modelKey: null }),
      watch(2, { brandHandle: 'f-p-journe', modelKey: 'chronometre-bleu' }),
    ])
    expect(result.items.map((i) => i.watch)).toEqual(['w-2'])
  })

  it('a watch is due when it was never looked up, or a refresh day has come', () => {
    const result = queue([
      watch(1),
      watch(2, { nextMarketRefresh: TODAY }),
      watch(3, { nextMarketRefresh: addDays(TODAY, 1) }),
      watch(4, { nextRetailRefresh: '2027-03-01T00:00:00.000Z' }),
      watch(5, { nextRetailRefresh: addDays(TODAY, 1) }),
    ])
    expect(result.items.map((i) => [i.watch, i.due])).toEqual([
      ['w-1', 'new'],
      ['w-4', 'retail'],
      ['w-2', 'market'],
    ])
  })

  it('a no-data watch waits until its no-data day, and is due on that day', () => {
    const result = queue([watch(1, { noDataUntil: addDays(TODAY, 1) }), watch(2, { noDataUntil: TODAY })])
    expect(result.items.map((i) => i.watch)).toEqual(['w-2'])
  })

  it('puts the watches with the most enquiry clicks first, then the longest overdue, then by handle', () => {
    const watches = [
      watch(1, { nextMarketRefresh: '2027-03-09' }),
      watch(2, { nextMarketRefresh: '2027-01-01' }),
      watch(3, { nextMarketRefresh: '2027-03-09' }),
      watch(4, { nextMarketRefresh: '2027-03-09' }),
    ]
    const result = queue(watches, { clicks: new Map([[3, 9], [4, 2]]) })
    expect(result.items.map((i) => i.watch)).toEqual(['w-3', 'w-4', 'w-2', 'w-1'])
  })

  it(`takes at most ${DAILY_QUOTA} lookups a day`, () => {
    const result = queue(Array.from({ length: 45 }, (_, n) => watch(n + 1)))
    expect(DAILY_QUOTA).toBe(40)
    expect(result.items).toHaveLength(40)
    expect(queue([watch(1), watch(2)], { quota: 1 }).items).toHaveLength(1)
  })

  it('a watch already looked up today is not queued again', () => {
    const result = queue([watch(1), watch(2)], { past: [row({ watchId: 1, outcome: 'range', noteWritten: true })] })
    expect(result.items.map((i) => i.watch)).toEqual(['w-2'])
  })

  it('after a blocked run nothing more is looked up that day; the next day the queue is back', () => {
    const past = [row({ watchId: 9, outcome: 'blocked', reason: 'human check' })]
    expect(queue([watch(1)], { past })).toMatchObject({ blocked: true, items: [] })
    expect(buildDailyQueue({ watches: [watch(1)], clicks: new Map(), past, today: addDays(TODAY, 1) })).toMatchObject({
      blocked: false,
      items: [{ watch: 'w-1' }],
    })
  })

  it('sends the collector only what it needs to search', () => {
    expect(queue([watch(7, { modelKey: 'mk-7' })]).items[0]).toEqual({
      watchId: 7,
      watch: 'w-7',
      brand: 'atelier-a',
      reference: 'REF-7',
      modelKey: 'mk-7',
      due: 'new',
    })
  })
})

describe('exhausted brands', () => {
  const empty = (date: string, brandHandle = 'atelier-a', watchId = 1) => row({ date, brandHandle, watchId })
  const noted = (date: string, brandHandle = 'atelier-a', watchId = 1) => row({ date, brandHandle, watchId, outcome: 'range', noteWritten: true })

  it('two empty runs in a row skip the brand for the next 7 days', () => {
    const past = [empty('2027-03-01'), empty('2027-03-02', 'atelier-a', 2)]
    expect(brandStates(past).get('atelier-a')).toEqual({ emptyRuns: 0, lookAgainOn: '2027-03-10' })
    for (let day = '2027-03-03'; day < '2027-03-10'; day = addDays(day, 1)) {
      expect(buildDailyQueue({ watches: [watch(3)], clicks: new Map(), past, today: day })).toMatchObject({ items: [], exhausted: ['atelier-a'] })
    }
    expect(buildDailyQueue({ watches: [watch(3)], clicks: new Map(), past, today: '2027-03-10' }).items).toHaveLength(1)
  })

  it('a run with a note in between resets the count', () => {
    const past = [empty('2027-03-01'), noted('2027-03-02'), empty('2027-03-03')]
    expect(brandStates(past).get('atelier-a')).toEqual({ emptyRuns: 1, lookAgainOn: null })
  })

  it('a lookup that adds a note ends the skip at once', () => {
    const past = [empty('2027-03-01'), empty('2027-03-02'), noted('2027-03-04')]
    expect(brandStates(past).get('atelier-a')).toEqual({ emptyRuns: 0, lookAgainOn: null })
  })

  it('after the skip, two more empty runs are needed', () => {
    const past = [empty('2027-03-01'), empty('2027-03-02'), empty('2027-03-10')]
    expect(brandStates(past).get('atelier-a')).toEqual({ emptyRuns: 1, lookAgainOn: '2027-03-10' })
    expect(buildDailyQueue({ watches: [watch(3)], clicks: new Map(), past, today: '2027-03-11' }).items).toHaveLength(1)
  })

  it('many empty lookups in one run count as one run; a blocked lookup is not a run', () => {
    const past = [empty('2027-03-01', 'atelier-a', 1), empty('2027-03-01', 'atelier-a', 2), row({ date: '2027-03-02', outcome: 'blocked' })]
    expect(brandStates(past).get('atelier-a')).toEqual({ emptyRuns: 1, lookAgainOn: null })
  })

  it('each brand is counted on its own', () => {
    const past = [empty('2027-03-01', 'b'), empty('2027-03-02', 'b'), empty('2027-03-02', 'c')]
    const states = brandStates(past)
    expect(states.get('b')?.lookAgainOn).toBe('2027-03-10')
    expect(states.get('c')).toEqual({ emptyRuns: 1, lookAgainOn: null })
  })
})

describe('the next refresh days after a lookup', () => {
  it(`a dealer range is refreshed after ${MARKET_REFRESH_DAYS} days`, () => {
    expect(MARKET_REFRESH_DAYS).toBe(30)
    expect(nextDates('range', null, TODAY)).toEqual({ nextMarketRefresh: '2027-04-09', nextRetailRefresh: null, noDataUntil: null })
  })

  it(`a retail note is refreshed every two months (${RETAIL_REFRESH_DAYS} days)`, () => {
    expect(RETAIL_REFRESH_DAYS).toBe(60)
    expect(nextDates('retail_only', null, TODAY)).toEqual({ nextMarketRefresh: null, nextRetailRefresh: '2027-05-09', noDataUntil: null })
  })

  it('no data: only the no-data day is set, the old note and its days are kept', () => {
    expect(nextDates('no_data', '2027-04-09', TODAY)).toEqual({ noDataUntil: '2027-04-09' })
  })

  it.each(['mixed_variants', 'single_listing_no_retail', 'retail_without_source', 'retail_without_date', 'no_reference'] as const)(
    'nothing written (%s): looked up again after the market refresh time, not tomorrow',
    (outcome) => {
      expect(nextDates(outcome, null, TODAY)).toEqual({ nextMarketRefresh: '2027-04-09' })
    },
  )
})

describe('reading the collector result lines', () => {
  const listing = { reference: 'REF-1', modelKey: null, priceUsd: 10_000, url: 'https://dealer.example/1' }

  it('accepts the queue’s day, lines and an optional blocked line', () => {
    expect(readResults({ date: TODAY, lines: [{ watch: 'w-1', listings: [listing] }] })).toEqual({
      ok: true,
      value: { date: TODAY, lines: [{ watch: 'w-1', listings: [{ ...listing, shownRetailUsd: null, seenOn: null }] }], blocked: null },
    })
    expect(readResults({ date: TODAY, lines: [], blocked: { watch: 'w-2', reason: 'human check' } })).toMatchObject({
      ok: true,
      value: { blocked: { watch: 'w-2', reason: 'human check' } },
    })
  })

  const d = (body: Record<string, unknown>) => ({ date: TODAY, ...body })
  it.each([
    ['not an object', []],
    ['no lines', d({})],
    ['no day', { lines: [] }],
    ['a day that is not a calendar day', { date: '10 March', lines: [] }],
    ['an extra field', d({ lines: [], note: 'x' })],
    ['a line without a watch', d({ lines: [{ listings: [] }] })],
    ['listings not a list', d({ lines: [{ watch: 'w-1', listings: 'none' }] })],
    ['a price that is text', d({ lines: [{ watch: 'w-1', listings: [{ ...listing, priceUsd: '10000' }] }] })],
    ['a price no watch has', d({ lines: [{ watch: 'w-1', listings: [{ ...listing, priceUsd: MAX_LISTING_PRICE_USD + 1 }] }] })],
    ['a listing with an extra field', d({ lines: [{ watch: 'w-1', listings: [{ ...listing, seller: 'x' }] }] })],
    ['a link that is not text', d({ lines: [{ watch: 'w-1', listings: [{ ...listing, url: 5 }] }] })],
    ['the same watch twice', d({ lines: [{ watch: 'w-1', listings: [] }, { watch: 'w-1', listings: [] }] })],
    ['more lines than the daily quota', d({ lines: Array.from({ length: DAILY_QUOTA + 1 }, (_, n) => ({ watch: `w-${n}`, listings: [] })) })],
    ['a blocked line without a reason', d({ lines: [], blocked: { watch: 'w-1' } })],
    ['a block at a watch that also has a line', d({ lines: [{ watch: 'w-1', listings: [] }], blocked: { watch: 'w-1', reason: 'human check' } })],
  ])('refuses %s', (_label, body) => {
    expect(readResults(body)).toMatchObject({ ok: false, error: expect.any(String) })
  })
})

// An in-memory stand-in for the tables, so a whole week runs without a database.
function memoryStore(watches: StoredWatch[], clicks: Map<number, number> = new Map(), failFor: Set<number> = new Set()) {
  const notes: Array<{ watchId: number; lowUsd: number; highUsd: number; date: string; sources: string[] }> = []
  const log: LookupRow[] = []
  const store: MarketStore = {
    activeWatches: async () => watches.filter((w) => w.status === 'active').map((w) => ({ ...w })),
    clickCounts: async () => new Map(clicks),
    pastLookups: async (sinceDay) => log.filter((r) => r.date >= sinceDay),
    // All or nothing, as the real store's transaction is.
    saveLookup: async ({ watchId, note, dates, row }) => {
      if (failFor.has(watchId)) throw new Error('the watch could not be saved')
      if (note) notes.push({ watchId, lowUsd: note.lowUsd, highUsd: note.highUsd, date: note.date, sources: note.sources })
      if (dates) Object.assign(watches.find((w) => w.id === watchId)!, dates)
      log.push(row)
    },
  }
  return { store, notes, log }
}

const stored = (n: number, brandHandle: string): StoredWatch => ({ ...watch(n, { brandHandle }), retailUsd: null, retailSourceUrl: null, retailCheckedOn: null })
const listingsFor = (w: { reference: string | null }): Listing[] =>
  [9_000, 10_000, 11_000].map((priceUsd, n) => ({ reference: w.reference, modelKey: null, priceUsd, url: `https://dealer.example/${w.reference}/${n}` }))

describe('a simulated week', () => {
  it('produces the right daily batches, notes and logs', async () => {
    // 30 watches of a brand the dealers sell, 30 of a brand nobody lists. The quiet brand's watches are popular, so
    // they come first; after two empty runs the brand is skipped and its quota goes to the other brand.
    const watches = [...Array.from({ length: 30 }, (_, n) => stored(n + 1, 'listed')), ...Array.from({ length: 30 }, (_, n) => stored(n + 101, 'quiet'))]
    const clicks = new Map(watches.filter((w) => w.brandHandle === 'quiet').map((w) => [w.id, 5]))
    const { store, notes, log } = memoryStore(watches, clicks)

    const start = '2027-03-01'
    const batches: Array<{ day: string; listed: number; quiet: number; blocked: boolean }> = []
    for (let n = 0; n < 7; n++) {
      const day = addDays(start, n)
      const plan = await planToday(store, day)
      const items = plan.items
      batches.push({
        day,
        listed: items.filter((i) => i.brand === 'listed').length,
        quiet: items.filter((i) => i.brand === 'quiet').length,
        blocked: plan.blocked,
      })
      const lines = items.map((i) => ({ watch: i.watch, listings: i.brand === 'listed' ? listingsFor(i) : [] }))
      await recordResults(store, day, { lines, blocked: null })
    }

    expect(batches).toEqual([
      // Day 1: the 30 popular quiet watches first, then 10 listed ones.
      { day: '2027-03-01', listed: 10, quiet: 30, blocked: false },
      // Day 2: nothing new for the quiet brand on day 1, but one empty run is not enough: none of its watches is due
      // (all wait 30 days for data), so the 20 listed watches left are looked up.
      { day: '2027-03-02', listed: 20, quiet: 0, blocked: false },
      { day: '2027-03-03', listed: 0, quiet: 0, blocked: false },
      { day: '2027-03-04', listed: 0, quiet: 0, blocked: false },
      { day: '2027-03-05', listed: 0, quiet: 0, blocked: false },
      { day: '2027-03-06', listed: 0, quiet: 0, blocked: false },
      { day: '2027-03-07', listed: 0, quiet: 0, blocked: false },
    ])
    expect(notes).toHaveLength(30)
    expect(notes[0]).toMatchObject({ date: '2027-03-01', lowUsd: 9_000, highUsd: 11_000 })
    expect(log).toHaveLength(60)
    expect(log.filter((r) => r.outcome === 'no_data')).toHaveLength(30)
    expect(watches.find((w) => w.id === 1)).toMatchObject({ nextMarketRefresh: '2027-03-31' })
    expect(watches.find((w) => w.id === 101)).toMatchObject({ noDataUntil: '2027-03-31' })
  })

  it('skips an exhausted brand for 7 days, records a blocked run once, and comes back after it', async () => {
    // 100 quiet watches (more than two days of quota) and 100 listed ones; nothing is ever due again inside the week.
    const watches = [...Array.from({ length: 100 }, (_, n) => stored(n + 1, 'quiet')), ...Array.from({ length: 100 }, (_, n) => stored(n + 1001, 'listed'))]
    const clicks = new Map(watches.filter((w) => w.brandHandle === 'quiet').map((w) => [w.id, 5]))
    const { store, log } = memoryStore(watches, clicks)

    const seen: Array<{ day: string; quiet: number; listed: number }> = []
    for (let n = 0; n < 12; n++) {
      const day = addDays('2027-03-01', n)
      const { items } = await planToday(store, day)
      seen.push({ day, quiet: items.filter((i) => i.brand === 'quiet').length, listed: items.filter((i) => i.brand === 'listed').length })
      const stop = day === '2027-03-04' ? 1 : Infinity
      const done = items.slice(0, Math.min(stop, items.length))
      await recordResults(store, day, {
        lines: done.map((i) => ({ watch: i.watch, listings: i.brand === 'listed' ? listingsFor(i) : [] })),
        blocked: stop < items.length ? { watch: items[stop].watch, reason: 'human check' } : null,
      })
    }

    expect(seen.slice(0, 3)).toEqual([
      { day: '2027-03-01', quiet: 40, listed: 0 },
      { day: '2027-03-02', quiet: 40, listed: 0 },
      // Two empty runs: the quiet brand is skipped on 3 to 9 March, so the quota goes to the listed brand.
      { day: '2027-03-03', quiet: 0, listed: 40 },
    ])
    expect(seen.slice(3, 9).every((d) => d.quiet === 0)).toBe(true)
    // 10 March: the skip is over and the 20 quiet watches never looked up come back first.
    expect(seen[9]).toEqual({ day: '2027-03-10', quiet: 20, listed: 0 })
    const blocked = log.filter((r) => r.outcome === 'blocked')
    expect(blocked).toHaveLength(1)
    expect(blocked[0]).toMatchObject({ date: '2027-03-04', reason: 'human check' })
    // 4 March: one lookup, then the human check; nothing else is looked up that day.
    expect(log.filter((r) => r.date === '2027-03-04')).toHaveLength(2)
  })
})

describe('writing the results', () => {
  it('runs the rules engine, writes the note with its sources and logs every lookup', async () => {
    const watches = [stored(1, 'listed'), stored(2, 'listed')]
    const { store, notes, log } = memoryStore(watches)
    const summary = await recordResults(store, TODAY, {
      lines: [
        { watch: 'w-1', listings: listingsFor(watches[0]) },
        { watch: 'w-2', listings: [] },
      ],
      blocked: null,
    })
    expect(summary).toEqual({ date: TODAY, looked: 2, notes: 1, nothingWritten: 1, ignored: [], failed: [], blocked: false })
    expect(notes).toEqual([{ watchId: 1, lowUsd: 9_000, highUsd: 11_000, date: TODAY, sources: listingsFor(watches[0]).map((l) => l.url) }])
    expect(log.map((r) => [r.watchId, r.outcome, r.noteWritten, r.listingsFound])).toEqual([
      [1, 'range', true, 3],
      [2, 'no_data', false, 0],
    ])
  })

  it('ignores a line for a watch that is not in today’s queue, and a second delivery of the same results', async () => {
    const watches = [stored(1, 'listed'), stored(2, 'listed')]
    watches[1].nextMarketRefresh = addDays(TODAY, 5)
    const { store, notes } = memoryStore(watches)
    const body = { lines: [{ watch: 'w-1', listings: listingsFor(watches[0]) }, { watch: 'w-2', listings: listingsFor(watches[1]) }, { watch: 'w-404', listings: [] }], blocked: null }
    expect(await recordResults(store, TODAY, body)).toMatchObject({ looked: 1, ignored: ['w-2', 'w-404'] })
    expect(await recordResults(store, TODAY, body)).toMatchObject({ looked: 0, ignored: ['w-1', 'w-2', 'w-404'] })
    expect(notes).toHaveLength(1)
  })

  it('a blocked delivery is logged once, at the watch where the collector stopped', async () => {
    const { store, log } = memoryStore([stored(1, 'listed'), stored(2, 'listed')])
    expect(await recordResults(store, TODAY, { lines: [], blocked: { watch: 'w-2', reason: 'human check' } })).toMatchObject({ blocked: true, looked: 0 })
    expect(log).toEqual([expect.objectContaining({ watchId: 2, outcome: 'blocked', reason: 'human check', noteWritten: false })])
    expect(await recordResults(store, TODAY, { lines: [], blocked: { watch: 'w-1', reason: 'again' } })).toMatchObject({ blocked: true, ignored: ['w-1'] })
    expect(log).toHaveLength(1)
  })

  it('uses the watch’s own retail price, link and checked day for a one-listing note', async () => {
    const one: StoredWatch = { ...stored(1, 'listed'), retailUsd: 20_000, retailSourceUrl: 'https://brand.example/ref-1', retailCheckedOn: '2027-02-01' }
    const { store, notes, log } = memoryStore([one])
    await recordResults(store, TODAY, { lines: [{ watch: 'w-1', listings: listingsFor(one).slice(0, 1) }], blocked: null })
    expect(log[0]).toMatchObject({ outcome: 'retail_only', noteWritten: true })
    expect(notes[0]).toMatchObject({ lowUsd: 20_000, highUsd: 20_000, sources: ['https://brand.example/ref-1'] })
    expect(one).toMatchObject({ nextRetailRefresh: '2027-05-09', nextMarketRefresh: null })
  })
})

describe('what the review found (B-5.2)', () => {
  it('a lookup whose save fails is not counted, leaves the watch due, and the lines after it are still written', async () => {
    const watches = [stored(1, 'listed'), stored(2, 'listed'), stored(3, 'listed')]
    const { store, notes, log } = memoryStore(watches, new Map(), new Set([2]))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const summary = await recordResults(store, TODAY, {
      lines: watches.map((w) => ({ watch: w.handle, listings: listingsFor(w) })),
      blocked: null,
    })
    expect(summary).toMatchObject({ looked: 2, notes: 2, failed: ['w-2'] })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
    expect(notes.map((n) => n.watchId)).toEqual([1, 3])
    expect(log.map((r) => r.watchId)).toEqual([1, 3])
    expect((await planToday(store, TODAY)).items.map((i) => i.watch)).toEqual(['w-2'])
  })

  it('clicks that arrive while the collector runs do not drop a line from the day', async () => {
    const watches = Array.from({ length: DAILY_QUOTA + 1 }, (_, n) => stored(n + 1, 'listed'))
    const clicks = new Map<number, number>()
    const { store, log } = memoryStore(watches, clicks)
    const { items } = await planToday(store, TODAY)
    expect(items).toHaveLength(DAILY_QUOTA)
    const left = watches.find((w) => !items.some((i) => i.watchId === w.id))!
    // The watch the plan left out becomes the most popular before the results arrive.
    const later = memoryStore(watches, new Map([[left.id, 50]]))
    later.log.push(...log)
    const summary = await recordResults(later.store, TODAY, { lines: items.map((i) => ({ watch: i.watch, listings: [] })), blocked: null })
    expect(summary).toMatchObject({ looked: DAILY_QUOTA, ignored: [] })
  })

  it('a second run the same day gets only what is left of the quota', async () => {
    const watches = Array.from({ length: 60 }, (_, n) => stored(n + 1, 'listed'))
    const { store } = memoryStore(watches)
    const first = await planToday(store, TODAY)
    await recordResults(store, TODAY, { lines: first.items.slice(0, 10).map((i) => ({ watch: i.watch, listings: listingsFor(i) })), blocked: null })
    expect((await planToday(store, TODAY)).items).toHaveLength(DAILY_QUOTA - 10)
    const extra = (await planToday(store, TODAY)).items.map((i) => ({ watch: i.watch, listings: [] }))
    const more = watches.slice(50).map((w) => ({ watch: w.handle, listings: [] }))
    const summary = await recordResults(store, TODAY, { lines: [...extra, ...more].slice(0, DAILY_QUOTA), blocked: null })
    expect(summary.looked).toBe(DAILY_QUOTA - 10)
  })

  it('a block reported at a live watch outside the queue is still logged, and stops the day', async () => {
    // The collector may name a watch that is not due at all (its refresh day is weeks away): still a human check.
    const outside = { ...stored(99, 'listed'), nextMarketRefresh: addDays(TODAY, 20) }
    const watches = [stored(1, 'listed'), outside]
    const { store, log } = memoryStore(watches)
    expect((await planToday(store, TODAY)).items.map((i) => i.watch)).toEqual(['w-1'])
    await recordResults(store, TODAY, { lines: [], blocked: { watch: outside.handle, reason: 'human check' } })
    expect(log).toEqual([expect.objectContaining({ watchId: outside.id, outcome: 'blocked' })])
    expect(await planToday(store, TODAY)).toMatchObject({ blocked: true, items: [] })
  })

  it('stores a rejected link shortened, so a runaway link cannot fill the log', async () => {
    const w = stored(1, 'listed')
    const { store, log } = memoryStore([w])
    const long = `https://dealer.example/${'x'.repeat(1500)}`
    await recordResults(store, TODAY, { lines: [{ watch: 'w-1', listings: [{ reference: 'OTHER', modelKey: null, priceUsd: 10_000, url: long }] }], blocked: null })
    expect(log[0].dropped).toEqual([{ url: long.slice(0, 300), reason: 'reference_mismatch' }])
  })

  it('over 32 days a watch comes back when its refresh day or its no-data wait is over', async () => {
    const watches = [stored(1, 'listed'), stored(2, 'quiet')]
    const { store } = memoryStore(watches)
    const seen: Record<string, string[]> = {}
    for (let n = 0; n < 32; n++) {
      const day = addDays('2027-01-01', n)
      const { items } = await planToday(store, day)
      if (items.length) seen[day] = items.map((i) => `${i.watch}:${i.due}`)
      await recordResults(store, day, { lines: items.map((i) => ({ watch: i.watch, listings: i.brand === 'listed' ? listingsFor(i) : [] })), blocked: null })
    }
    expect(seen).toEqual({
      '2027-01-01': ['w-1:new', 'w-2:new'],
      // 30 days later: the range is due for its refresh; the no-data watch waited its 30 days.
      // The no-data watch is no longer 'new': its due day is the end of its wait.
      '2027-01-31': ['w-1:market', 'w-2:market'],
    })
  })
})
