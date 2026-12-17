// A-1.13 fix (live test 17 Dec 2026): activation must read the watch field Person B's table stores, `holdReasons`
// (src/collections/Watches.ts, team/contracts/data-model.md), not `holds`. A held watch stays draft as "held for review"
// in the preview, and activating never tries to make it active.
import { describe, expect, it, vi } from 'vitest'

import { activateBrand, previewBrandActivation, type ActingUser, type ActivationPayload } from '@/server/activation/activate-brand'

const OWNER: ActingUser = { id: 1, email: 'owner@example.test', role: 'owner' }
const complete = {
  title: 'Sample',
  reference: 'REF-1',
  sourceUrl: 'https://example.com/source',
  status: 'draft',
  shopifyVisibility: 'live',
}

// Watches exactly as Payload returns them: the hold list is in `holdReasons`.
function fake(watches: Array<Record<string, unknown>>) {
  const updates: Array<{ collection: string; id: number | string }> = []
  const payload = {
    findByID: vi.fn(async () => ({ id: 10, handle: 'sample-atelier', status: 'draft', excluded: false })),
    find: vi.fn(async () => ({ docs: watches, hasNextPage: false })),
    update: vi.fn(async (args: { collection: string; id: number | string }) => {
      updates.push({ collection: args.collection, id: args.id })
      return {}
    }),
  } as unknown as ActivationPayload
  return { payload, updates }
}

describe('activation reads holdReasons, the stored field name', () => {
  it('a watch with holdReasons stays draft, as held for review, in the preview', async () => {
    const { payload } = fake([
      { id: 1, ...complete, holdReasons: ['description quotes a price not yet checked'] },
      { id: 2, ...complete, holdReasons: [] },
    ])
    const result = await previewBrandActivation(payload, 10, OWNER)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.activate).toEqual([2])
    expect(result.plan.stayDraft).toEqual([{ id: 1, reasons: ['held for review'] }])
    expect(result.plan.reasons).toEqual({ 'held for review': 1 })
  })

  it('activating never asks to make a held watch active', async () => {
    const { payload, updates } = fake([{ id: 1, ...complete, holdReasons: ['x'] }])
    const result = await activateBrand(payload, 10, OWNER)
    expect(result.ok).toBe(true)
    expect(updates.filter((u) => u.collection === 'watches')).toEqual([])
  })
})
