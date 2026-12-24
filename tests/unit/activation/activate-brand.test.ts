// A-1.13: previewBrandActivation and activateBrand (PRD 7.4, guide 14.3 and 14.4). The service is tested here against a
// fake with the same shape as the part of Payload's local API it uses. The five integration tests of the guide (a real
// test database, the audit log) wait for Person B's tables and the audit log (B-1.3, B-1.6, B-1.7); see the evidence file.
import { describe, expect, it, vi } from 'vitest'

import {
  activateBrand,
  previewBrandActivation,
  type ActingUser,
  type ActivationPayload,
  type BrandDoc,
  type WatchDoc,
} from '@/server/activation/activate-brand'

type Role = 'owner' | 'editor' | 'sales' | 'system'
const as = (role: Role | null): ActingUser => ({ id: 1, email: 'owner@example.test', role })
const OWNER = as('owner')

const brandDoc = (extra: Partial<BrandDoc> = {}): BrandDoc => ({ id: 10, handle: 'sample-atelier', status: 'draft', excluded: false, ...extra })
const watchDoc = (id: number, extra: Partial<WatchDoc> = {}): WatchDoc => ({
  id,
  title: `Sample ${id}`,
  reference: `REF-${id}`,
  sourceUrl: 'https://example.com/source',
  holdReasons: [],
  status: 'draft',
  shopifyVisibility: 'live',
  ...extra,
})

type Options = {
  brand?: BrandDoc | null
  watches?: WatchDoc[]
  pageSize?: number
  /** ids whose update throws, and with what */
  failing?: Record<string, unknown>
  failBrand?: unknown
}

function fake(options: Options = {}) {
  const brand = options.brand === undefined ? brandDoc() : options.brand
  const watches = new Map((options.watches ?? []).map((w) => [String(w.id), { ...w }]))
  const log: Array<{ collection: string; id: number | string; data: unknown }> = []

  const findByID = vi.fn(async (args: { collection: string; id: number | string }) => (args.collection === 'brands' ? brand : null))
  const find = vi.fn(async (args: { collection: string; where: { brand: { equals: number | string } }; limit: number; page: number }) => {
    const all = [...watches.values()]
    const size = options.pageSize ?? args.limit
    const start = (args.page - 1) * size
    const docs = all.slice(start, start + size)
    const hasNextPage = start + size < all.length
    return { docs, hasNextPage, nextPage: hasNextPage ? args.page + 1 : null }
  })
  const update = vi.fn(async (args: { collection: string; id: number | string; data: { status: string } }) => {
    if (args.collection === 'brands' && options.failBrand !== undefined) throw options.failBrand
    if (args.collection === 'watches' && options.failing && String(args.id) in options.failing) throw options.failing[String(args.id)]
    log.push({ collection: args.collection, id: args.id, data: args.data })
    if (args.collection === 'brands' && brand) brand.status = args.data.status as BrandDoc['status']
    if (args.collection === 'watches') Object.assign(watches.get(String(args.id)) as object, args.data)
    return {}
  })
  const payload = { findByID, find, update } as unknown as ActivationPayload
  return { payload, findByID, find, update, log, watches, brand }
}

const ruleRefusal = (message: string) => Object.assign(new Error(message), { status: 400 })

describe('only the owner', () => {
  it.each<Role | null>(['editor', 'sales', 'system', null])('is refused for the %s role, before anything is read or changed', async (role) => {
    const f = fake({ watches: [watchDoc(1)] })
    for (const run of [previewBrandActivation, activateBrand]) {
      await expect(run(f.payload, 10, as(role), {})).resolves.toEqual({ ok: false, reason: 'forbidden' })
    }
    expect(f.findByID).not.toHaveBeenCalled()
    expect(f.find).not.toHaveBeenCalled()
    expect(f.update).not.toHaveBeenCalled()
  })

  it('is refused when nobody is signed in', async () => {
    const f = fake({ watches: [watchDoc(1)] })
    await expect(activateBrand(f.payload, 10, null, {})).resolves.toEqual({ ok: false, reason: 'forbidden' })
    expect(f.update).not.toHaveBeenCalled()
  })
})

describe('previewBrandActivation', () => {
  it('counts what would go active and what would stay draft, and writes nothing', async () => {
    const f = fake({ watches: [watchDoc(1), watchDoc(2), watchDoc(3, { sourceUrl: null }), watchDoc(4, { status: 'active' })] })
    const result = await previewBrandActivation(f.payload, 10, OWNER, {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.brand).toEqual({ id: 10, handle: 'sample-atelier', status: 'draft' })
    expect(result.plan.counts).toEqual({ activate: 2, stayDraft: 1, alreadyActive: 1, archived: 0 })
    expect(result.plan.reasons).toEqual({ 'no source link': 1 })
    expect(f.update).not.toHaveBeenCalled()
  })

  it('reads every watch of the brand, not only the first page', async () => {
    const watches = Array.from({ length: 250 }, (_, i) => watchDoc(i + 1))
    const f = fake({ watches, pageSize: 100 })
    const result = await previewBrandActivation(f.payload, 10, OWNER, {})
    expect(f.find).toHaveBeenCalledTimes(3)
    expect(result.ok && result.plan.counts.activate).toBe(250)
  })

  it('asks only for the watches of this brand, as the owner, with access rules on', async () => {
    const f = fake({ watches: [watchDoc(1)] })
    await previewBrandActivation(f.payload, 10, OWNER, {})
    const args = f.find.mock.calls[0][0] as unknown as Record<string, unknown>
    expect(args).toMatchObject({ collection: 'watches', where: { brand: { equals: 10 } }, user: OWNER, overrideAccess: false })
  })

  it('passes the owner\'s box about records not live on Shopify to the planner', async () => {
    const watches = [watchDoc(1, { shopifyVisibility: 'hidden' }), watchDoc(2)]
    const off = await previewBrandActivation(fake({ watches }).payload, 10, OWNER, {})
    const on = await previewBrandActivation(fake({ watches }).payload, 10, OWNER, { includeNotLive: true })
    expect(off.ok && off.plan.counts.activate).toBe(1)
    expect(on.ok && on.plan.counts.activate).toBe(2)
  })

  it('stops for a brand that does not exist', async () => {
    const f = fake({ brand: null })
    await expect(previewBrandActivation(f.payload, 99, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_not_found' })
    expect(f.find).not.toHaveBeenCalled()
  })

  it.each([
    ['flagged as excluded', brandDoc({ excluded: true })],
    ['on the owner\'s excluded list', brandDoc({ handle: 'graham' })],
  ])('stops for a brand %s', async (_name, brand) => {
    const f = fake({ brand, watches: [watchDoc(1)] })
    await expect(previewBrandActivation(f.payload, 10, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_excluded' })
    expect(f.find).not.toHaveBeenCalled()
  })

  it('stops for an archived brand: this button does not bring it back', async () => {
    const f = fake({ brand: brandDoc({ status: 'archived' }), watches: [watchDoc(1)] })
    await expect(previewBrandActivation(f.payload, 10, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_archived' })
  })

  it('reads a watch whose fields are missing or odd as one that cannot go live, never as one that can', async () => {
    const f = fake({
      watches: [
        { id: 1 } as WatchDoc,
        watchDoc(2, { holdReasons: [null, { reason: 'x' }] as unknown as string[] }),
        watchDoc(3, { status: 'sold' as never }),
        watchDoc(4, { shopifyVisibility: 'maybe' as never }),
      ],
    })
    const result = await previewBrandActivation(f.payload, 10, OWNER, {})
    expect(result.ok && result.plan.counts).toEqual({ activate: 0, stayDraft: 3, alreadyActive: 0, archived: 1 })
  })
})

describe('activateBrand', () => {
  it('activates the brand first, then each complete watch, as the owner', async () => {
    const f = fake({ watches: [watchDoc(1), watchDoc(2, { sourceUrl: null }), watchDoc(3)] })
    const result = await activateBrand(f.payload, 10, OWNER, {})
    expect(result).toMatchObject({ ok: true, brandActivated: true, activated: [1, 3], refused: [] })
    expect(f.log).toEqual([
      { collection: 'brands', id: 10, data: { status: 'active' } },
      { collection: 'watches', id: 1, data: { status: 'active' } },
      { collection: 'watches', id: 3, data: { status: 'active' } },
    ])
    for (const call of f.update.mock.calls) {
      expect(call[0]).toMatchObject({ user: OWNER, overrideAccess: false, depth: 0 })
    }
  })

  it('leaves a watch that stays draft exactly as it was', async () => {
    const f = fake({ watches: [watchDoc(2, { sourceUrl: null })] })
    await activateBrand(f.payload, 10, OWNER, {})
    expect(f.watches.get('2')?.status).toBe('draft')
    expect(f.log.filter((entry) => entry.collection === 'watches')).toEqual([])
  })

  it('reports the plan counts and the reasons it left watches draft', async () => {
    const f = fake({ watches: [watchDoc(1), watchDoc(2, { sourceUrl: null }), watchDoc(3, { holdReasons: ['x'] })] })
    const result = await activateBrand(f.payload, 10, OWNER, {})
    expect(result.ok && result.counts).toEqual({ activate: 1, stayDraft: 2, alreadyActive: 0, archived: 0 })
    expect(result.ok && result.reasons).toEqual({ 'no source link': 1, 'held for review': 1 })
  })

  it('a second run activates nothing more and writes nothing', async () => {
    const f = fake({ watches: [watchDoc(1), watchDoc(2, { sourceUrl: null })] })
    await activateBrand(f.payload, 10, OWNER, {})
    f.update.mockClear()
    const again = await activateBrand(f.payload, 10, OWNER, {})
    expect(again).toMatchObject({ ok: true, brandActivated: false, activated: [], refused: [] })
    expect(f.update).not.toHaveBeenCalled()
  })

  it('does not touch the brand when it is already active, but still activates its draft watches', async () => {
    const f = fake({ brand: brandDoc({ status: 'active' }), watches: [watchDoc(1)] })
    const result = await activateBrand(f.payload, 10, OWNER, {})
    expect(result).toMatchObject({ ok: true, brandActivated: false, activated: [1] })
    expect(f.log).toEqual([{ collection: 'watches', id: 1, data: { status: 'active' } }])
  })

  it('refuses an excluded brand before changing anything', async () => {
    for (const brand of [brandDoc({ excluded: true }), brandDoc({ handle: 'oris' })]) {
      const f = fake({ brand, watches: [watchDoc(1)] })
      await expect(activateBrand(f.payload, 10, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_excluded' })
      expect(f.update).not.toHaveBeenCalled()
      expect(f.find).not.toHaveBeenCalled()
    }
  })

  it('stops for a brand that does not exist, and for an archived one, writing nothing', async () => {
    const missing = fake({ brand: null })
    await expect(activateBrand(missing.payload, 99, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_not_found' })
    const archived = fake({ brand: brandDoc({ status: 'archived' }), watches: [watchDoc(1)] })
    await expect(activateBrand(archived.payload, 10, OWNER, {})).resolves.toEqual({ ok: false, reason: 'brand_archived' })
    expect(missing.update).not.toHaveBeenCalled()
    expect(archived.update).not.toHaveBeenCalled()
  })

  it('honours the owner\'s box about records not live on Shopify', async () => {
    const watches = [watchDoc(1, { shopifyVisibility: 'hidden' }), watchDoc(2)]
    const off = fake({ watches })
    expect((await activateBrand(off.payload, 10, OWNER, {})).ok && off.watches.get('1')?.status).toBe('draft')
    const on = fake({ watches })
    await activateBrand(on.payload, 10, OWNER, { includeNotLive: true })
    expect(on.watches.get('1')?.status).toBe('active')
  })
})

describe('when a save is refused or fails', () => {
  it('a save rule that refuses one watch is reported, and the others still go active', async () => {
    const f = fake({
      watches: [watchDoc(1), watchDoc(2), watchDoc(3)],
      failing: { '2': ruleRefusal('A watch needs an estimate before it can go live.') },
    })
    const result = await activateBrand(f.payload, 10, OWNER, {})
    expect(result).toMatchObject({
      ok: true,
      activated: [1, 3],
      refused: [{ id: 2, message: 'A watch needs an estimate before it can go live.' }],
    })
    expect(f.watches.get('2')?.status).toBe('draft')
  })

  it('a save rule that refuses the brand stops everything, with its message', async () => {
    const f = fake({ watches: [watchDoc(1)], failBrand: ruleRefusal('The brand needs a description first.') })
    await expect(activateBrand(f.payload, 10, OWNER, {})).resolves.toEqual({
      ok: false,
      reason: 'brand_refused',
      message: 'The brand needs a description first.',
    })
    expect(f.watches.get('1')?.status).toBe('draft')
  })

  it('a failure that is not a rule (the database) stops the run, says how far it got, and a repeat finishes the job', async () => {
    const failing: Record<string, unknown> = { '3': new Error('connection to db.internal:5432 refused, password=hunter2') }
    const f = fake({ watches: [watchDoc(1), watchDoc(2), watchDoc(3), watchDoc(4)], failing })
    const first = await activateBrand(f.payload, 10, OWNER, {})
    expect(first).toEqual({ ok: false, reason: 'incomplete', brandActivated: true, activated: [1, 2], remaining: 2 })
    expect(JSON.stringify(first)).not.toContain('hunter2')
    expect(f.watches.get('4')?.status).toBe('draft')

    // The fault is gone: the next run, on the same data, activates only what is left and leaves the brand alone.
    delete failing['3']
    f.update.mockClear()
    expect(await activateBrand(f.payload, 10, OWNER, {})).toMatchObject({ ok: true, brandActivated: false, activated: [3, 4] })
    expect(f.update).toHaveBeenCalledTimes(2)
  })

  it('a failure while activating the brand itself changes no watch', async () => {
    const f = fake({ watches: [watchDoc(1)], failBrand: new Error('socket hang up') })
    await expect(activateBrand(f.payload, 10, OWNER, {})).resolves.toEqual({
      ok: false,
      reason: 'incomplete',
      brandActivated: false,
      activated: [],
      remaining: 1,
    })
    expect(f.log).toEqual([])
  })

  it('does not take a rule message longer than a sentence or two', async () => {
    const f = fake({ watches: [watchDoc(1)], failing: { '1': ruleRefusal('x'.repeat(5000)) } })
    const result = await activateBrand(f.payload, 10, OWNER, {})
    const refused = result.ok ? result.refused : []
    expect(refused[0].message.length).toBeLessThanOrEqual(300)
  })
})
