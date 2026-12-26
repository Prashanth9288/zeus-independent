import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User } from '@/payload-types'
import { loadQueueView } from '@/server/market/queue-view'

// B-5.3 (PRD ADM-5): the market-note queue screen's data on the real tables, read as the signed-in person. The due
// order uses enquiry counts that an editor may not read as leads (only a number per watch leaves the server), and a
// note is corrected through its own form: an editor may change it, a sales person may not.
const payload = await getPayload({ config })
const PASSWORD = 'long-enough-password-1'
type Actor = User & { collection: 'users' }
const people = {} as Record<'owner' | 'editor' | 'sales', Actor>
// A day in the past: the market-notes table refuses a note dated after today.
const TODAY = '2026-12-01'
const ids: Record<string, number> = {}
let noteId = 0

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales'] as const) {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-b53@example.test`, password: PASSWORD, role } })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  const brand = (await payload.create({ collection: 'brands', data: { handle: 'b53-house', name: 'B53 House', status: 'active' } as Brand })).id
  for (const [handle, status, extra] of [
    ['b53-hot', 'active', {}],
    ['b53-cold', 'active', {}],
    ['b53-wait', 'active', { noDataUntil: '2026-12-20T00:00:00.000Z' }],
    ['b53-draft', 'draft', {}],
  ] as const) {
    const made = await payload.db.create({
      collection: 'watches',
      data: { handle, brand, title: `Title ${handle}`, reference: `REF-${handle}`, status, sourceUrl: 'https://example.com/w', ...extra },
    })
    ids[handle] = made.id as number
  }
  for (let n = 0; n < 2; n++) {
    await payload.create({ collection: 'leads', overrideAccess: true, data: { type: 'enquiry', code: `ZI-B53${n}`, watch: ids['b53-cold'], brand } })
  }
  noteId = (await payload.db.create({
    collection: 'market-notes',
    data: { watch: ids['b53-hot'], lowUsd: 10_000, highUsd: 12_000, date: '2026-11-25T00:00:00.000Z', basis: 'dealer_listings', sources: ['https://dealer.example/1', 'https://dealer.example/2', 'https://dealer.example/3'], dataPoints: 3, scope: 'reference' },
  })).id as number
  await payload.db.create({
    collection: 'lookup-log',
    data: { date: '2026-11-28T00:00:00.000Z', watch: ids['b53-cold'], brandHandle: 'b53-house', scope: 'reference', outcome: 'mixed_variants', noteWritten: false, listingsFound: 4, listingsMatched: 4, listingsUsed: 0 },
  })
})

const mine = <T extends { handle?: string; brand?: string }>(rows: T[]) => rows.filter((r) => (r.handle ?? '').startsWith('b53-'))

describe('the market queue screen on the real tables', () => {
  it.each(['editor', 'sales'] as const)('%s sees what is due, the enquired-about watch first, live watches only', async (role) => {
    const view = await loadQueueView(payload, people[role], TODAY)
    expect(mine(view.due).map((d) => [d.handle, d.due, d.inTodaysRun])).toEqual([
      ['b53-cold', 'new', true],
      ['b53-hot', 'new', true],
    ])
  })

  it('lists the failed lookup, the no-data wait, the coverage and the recent note', async () => {
    const view = await loadQueueView(payload, people.editor, TODAY)
    expect(mine(view.failed)).toEqual([
      expect.objectContaining({ handle: 'b53-cold', date: '2026-11-28', outcome: 'mixed_variants', brand: 'B53 House' }),
    ])
    expect(mine(view.noData)).toEqual([expect.objectContaining({ handle: 'b53-wait', until: '2026-12-20' })])
    expect(view.coverage.find((c) => c.brand === 'b53-house')).toEqual({ brand: 'b53-house', name: 'B53 House', watches: 3, withNote: 1 })
    expect(view.recentNotes.filter((n) => n.watchId === ids['b53-hot'])).toEqual([
      { id: noteId, watchId: ids['b53-hot'], title: 'Title b53-hot', lowUsd: 10_000, highUsd: 12_000, date: '2026-11-25', basis: 'dealer_listings' },
    ])
  })
})

describe('correcting a note from the queue', () => {
  it('an editor may change the note; a sales person may not', async () => {
    await expect(
      payload.update({ collection: 'market-notes', id: noteId, data: { highUsd: 12_500 }, user: people.sales, overrideAccess: false }),
    ).rejects.toMatchObject({ status: 403 })
    const changed = await payload.update({ collection: 'market-notes', id: noteId, data: { highUsd: 12_500 }, user: people.editor, overrideAccess: false })
    expect(changed.highUsd).toBe(12_500)
  })
})
