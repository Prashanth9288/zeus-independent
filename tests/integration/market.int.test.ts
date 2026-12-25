import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User } from '@/payload-types'
import { handleMarketQueue, handleMarketResults, payloadMarketStore, planToday, recordResults } from '@/server/market'

// B-5.2 (PRD PIPE-4): the daily market job against the real tables. The lookup log refuses every write through the
// API (only the job writes it); the queue reads live watches and enquiry clicks; the writer stores the note with its
// sources, moves the watch's refresh days and logs the lookup; the routes let in only the system account's key.
const payload = await getPayload({ config })
const PASSWORD = 'long-enough-password-1'
const KEY = 'b52-system-key-made-up-for-the-test-database-only'
type Actor = User & { collection: 'users' }
const people = {} as Record<'owner' | 'editor' | 'system', Actor>
// A day in the past: the market-notes table refuses a note dated after today (the job itself uses today).
const TODAY = '2026-12-01'

const watchIds: Record<string, number> = {}
const dealer = (n: number) => `https://dealer.example/b52-a/${n}`

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'system'] as const) {
    const made = await payload.create({
      collection: 'users',
      data: { email: `${role}-b52@example.test`, password: PASSWORD, role, ...(role === 'system' ? { apiKey: KEY } : {}) },
    })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  const brand = (await payload.create({ collection: 'brands', data: { handle: 'b52-atelier', name: 'B52 Atelier', status: 'active' } as Brand })).id
  // Straight into the table, as the brand-search test does: the queue only reads these rows.
  for (const [handle, reference, status] of [
    ['b52-popular', 'B52-1', 'active'],
    ['b52-quiet', 'B52-2', 'active'],
    ['b52-draft', 'B52-3', 'draft'],
  ] as const) {
    const row = await payload.db.create({
      collection: 'watches',
      data: { handle, brand, title: handle, reference, status, sourceUrl: 'https://example.com/w' },
    })
    watchIds[handle] = row.id as number
  }
  for (let n = 0; n < 3; n++) {
    await payload.create({ collection: 'leads', overrideAccess: true, data: { type: 'enquiry', code: `ZI-B52${n}`, watch: watchIds['b52-popular'], brand } })
  }
})

const row = {
  date: TODAY,
  brandHandle: 'b52-atelier',
  scope: 'reference',
  outcome: 'no_data',
} as const

describe('lookup-log: only the job writes it', () => {
  it.each(['owner', 'system'] as const)('the API refuses a row from %s', async (role) => {
    await expect(
      payload.create({ collection: 'lookup-log', data: { ...row, watch: watchIds['b52-quiet'] }, user: people[role], overrideAccess: false }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('staff can read it; someone not signed in cannot', async () => {
    await expect(payload.find({ collection: 'lookup-log', user: people.editor, overrideAccess: false })).resolves.toBeTruthy()
    await expect(payload.find({ collection: 'lookup-log', overrideAccess: false })).rejects.toMatchObject({ status: 403 })
  })
})

describe('the daily job on the real tables', () => {
  const store = payloadMarketStore(payload)

  it('queues live watches only, the one with enquiry clicks first', async () => {
    const queue = await planToday(store, TODAY)
    expect(queue.items.map((i) => i.watch)).toEqual(['b52-popular', 'b52-quiet'])
    expect(queue.items[0]).toMatchObject({ brand: 'b52-atelier', reference: 'B52-1', due: 'new' })
  })

  it('writes the note with its sources, moves the refresh days and logs each lookup', async () => {
    const listings = [9_000, 10_000, 11_000].map((priceUsd, n) => ({ reference: 'B52-1', modelKey: null, priceUsd, url: dealer(n) }))
    const summary = await recordResults(store, TODAY, {
      lines: [
        { watch: 'b52-popular', listings },
        { watch: 'b52-quiet', listings: [] },
      ],
      blocked: null,
    })
    expect(summary).toMatchObject({ looked: 2, notes: 1, nothingWritten: 1, ignored: [] })

    const notes = await payload.find({ collection: 'market-notes', where: { watch: { equals: watchIds['b52-popular'] } }, overrideAccess: true })
    expect(notes.docs).toHaveLength(1)
    expect(notes.docs[0]).toMatchObject({ lowUsd: 9_000, highUsd: 11_000, basis: 'dealer_listings', sources: [dealer(0), dealer(1), dealer(2)], scope: 'reference', dataPoints: 3 })

    const popular = await payload.findByID({ collection: 'watches', id: watchIds['b52-popular'], overrideAccess: true })
    expect(popular.nextMarketRefresh?.slice(0, 10)).toBe('2026-12-31')
    const quiet = await payload.findByID({ collection: 'watches', id: watchIds['b52-quiet'], overrideAccess: true })
    expect(quiet.noDataUntil?.slice(0, 10)).toBe('2026-12-31')

    const log = await payload.find({ collection: 'lookup-log', sort: 'id', overrideAccess: true })
    expect(log.docs.map((r) => [r.outcome, r.noteWritten, r.listingsFound])).toEqual([
      ['range', true, 3],
      ['no_data', false, 0],
    ])
    expect(log.docs[0].date.slice(0, 10)).toBe(TODAY)

    // Looked up today: the queue is empty, and the same results again change nothing.
    expect((await planToday(store, TODAY)).items).toEqual([])
    expect(await recordResults(store, TODAY, { lines: [{ watch: 'b52-popular', listings }], blocked: null })).toMatchObject({ looked: 0, ignored: ['b52-popular'] })
    expect((await payload.count({ collection: 'market-notes', where: { watch: { equals: watchIds['b52-popular'] } }, overrideAccess: true })).totalDocs).toBe(1)
  })
})

describe('one lookup is saved all or nothing', () => {
  it('a watch the save rules refuse leaves no note and no log row, and the next line is still written', async () => {
    const brand = (await payload.create({ collection: 'brands', data: { handle: 'b52-older', name: 'B52 Older', status: 'active' } as Brand })).id
    // An older row straight in the table: a retail price without its source link, which a normal save refuses.
    const refused = (await payload.db.create({
      collection: 'watches',
      data: { handle: 'b52-refused', brand, title: 'Refused', reference: 'B52-9', status: 'active', retailPriceUsd: 1000, sourceUrl: 'https://example.com/w' },
    })).id as number
    const fine = (await payload.db.create({
      collection: 'watches',
      data: { handle: 'b52-fine', brand, title: 'Fine', reference: 'B52-8', status: 'active', sourceUrl: 'https://example.com/w' },
    })).id as number
    const listing = (reference: string, n: number) => ({ reference, modelKey: null, priceUsd: 10_000 + n * 1_000, url: `https://dealer.example/b52-older/${reference}/${n}` })
    const day = '2026-12-03'
    const store = payloadMarketStore(payload)
    const quiet = console.error
    console.error = () => {}
    const summary = await recordResults(store, day, {
      lines: [
        { watch: 'b52-refused', listings: [0, 1, 2].map((n) => listing('B52-9', n)) },
        { watch: 'b52-fine', listings: [0, 1, 2].map((n) => listing('B52-8', n)) },
      ],
      blocked: null,
    }).finally(() => {
      console.error = quiet
    })
    expect(summary).toMatchObject({ looked: 1, notes: 1, failed: ['b52-refused'] })
    const count = async (collection: 'market-notes' | 'lookup-log', watch: number) =>
      (await payload.count({ collection, where: { watch: { equals: watch } }, overrideAccess: true })).totalDocs
    expect(await count('market-notes', refused)).toBe(0)
    expect(await count('lookup-log', refused)).toBe(0)
    expect(await count('market-notes', fine)).toBe(1)
    expect(await count('lookup-log', fine)).toBe(1)
    // Nothing of the refused lookup was kept, so the watch is taken again.
    expect((await planToday(store, day)).items.map((i) => i.watch)).toContain('b52-refused')
  })
})

describe('the market routes and the real sign-in check', () => {
  const deps = { authenticate: async (headers: Headers) => (await payload.auth({ headers })).user, today: () => '2026-12-02', store: payloadMarketStore(payload) }
  const post = (headers: Record<string, string>) =>
    new Request('https://zi.example/api/market/queue', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })

  it('the system account’s key gets the queue', async () => {
    const response = await handleMarketQueue(post({ Authorization: `users API-Key ${KEY}` }), deps)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, date: '2026-12-02', blocked: false })
  })

  it.each([
    ['no key', {}],
    ['a wrong key', { Authorization: `users API-Key ${KEY}-wrong` }],
  ])('%s gets 403', async (_label, headers) => {
    expect((await handleMarketQueue(post(headers), deps)).status).toBe(403)
    expect((await handleMarketResults(post(headers), deps)).status).toBe(403)
  })
})
