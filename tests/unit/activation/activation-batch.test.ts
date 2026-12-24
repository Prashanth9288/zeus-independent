// A-1.13: planBatch decides which watches of a brand go active and which stay draft, and why (PRD 7.4, rule R11,
// decisions D7 and D11). It is a pure rule: no database, no Payload.
import { describe, expect, it } from 'vitest'

import { missingForActivation } from '@/domain/rules/activation'
import {
  canActivateBrands,
  planBatch,
  STAY_DRAFT_REASONS,
  type PlannerBrand,
  type PlannerWatch,
  type StayDraftReason,
} from '@/domain/rules/activation-batch'

const brand: PlannerBrand = { handle: 'sample-atelier' }
const watch = (id: number, extra: Partial<PlannerWatch> = {}): PlannerWatch => ({
  id,
  title: `Sample ${id}`,
  reference: `REF-${id}`,
  sourceUrl: 'https://example.com/source',
  holds: [],
  status: 'draft',
  shopifyVisibility: 'live',
  ...extra,
})

describe('a complete watch', () => {
  it('goes active', () => {
    const plan = planBatch(brand, [watch(1), watch(2)], {})
    expect(plan.activate).toEqual([1, 2])
    expect(plan.stayDraft).toEqual([])
    expect(plan.counts).toEqual({ activate: 2, stayDraft: 0, alreadyActive: 0, archived: 0 })
  })

  it('keeps the order it was given', () => {
    expect(planBatch(brand, [watch(3), watch(1), watch(2)], {}).activate).toEqual([3, 1, 2])
  })

  it('needs a reference or a name, not both', () => {
    const plan = planBatch(brand, [watch(1, { title: null }), watch(2, { reference: null })], {})
    expect(plan.activate).toEqual([1, 2])
  })

  it('goes active with no reason to wait when the brand is still a draft (the brand is activated first)', () => {
    expect(planBatch({ handle: 'sample-atelier' }, [watch(1)], {}).activate).toEqual([1])
  })

  it('does nothing for an empty brand', () => {
    const plan = planBatch(brand, [], {})
    expect(plan.counts).toEqual({ activate: 0, stayDraft: 0, alreadyActive: 0, archived: 0 })
    expect(plan.reasons).toEqual({})
  })
})

describe('a watch that stays draft says why', () => {
  const cases: Array<[StayDraftReason, Partial<PlannerWatch>]> = [
    ['no source link', { sourceUrl: null }],
    ['no source link', { sourceUrl: 'not a link' }],
    ['no source link', { sourceUrl: 'https://wa.me/123' }],
    ['no reference or name', { title: null, reference: null }],
    ['no reference or name', { title: '   ', reference: '' }],
    ['held for review', { holds: ['description quotes a price not yet checked'] }],
    ['held for review', { holds: [''] }],
    ['not live on Shopify', { shopifyVisibility: 'hidden' }],
    ['not live on Shopify', { shopifyVisibility: 'unknown' }],
  ]
  it.each(cases)('%s: %o', (reason, extra) => {
    const plan = planBatch(brand, [watch(1, extra)], {})
    expect(plan.activate).toEqual([])
    expect(plan.stayDraft).toEqual([{ id: 1, reasons: [reason] }])
    expect(plan.reasons).toEqual({ [reason]: 1 })
  })

  it('lists every reason once, in a fixed order, even when a watch has several holds', () => {
    const plan = planBatch(
      brand,
      [watch(1, { title: null, reference: null, sourceUrl: null, holds: ['a', 'b'], shopifyVisibility: 'hidden' })],
      {},
    )
    expect(plan.stayDraft).toEqual([
      { id: 1, reasons: ['no reference or name', 'no source link', 'held for review', 'not live on Shopify'] },
    ])
  })

  it('counts each reason by the number of watches that have it', () => {
    const plan = planBatch(
      brand,
      [watch(1, { sourceUrl: null }), watch(2, { sourceUrl: null, holds: ['x'] }), watch(3), watch(4, { shopifyVisibility: 'hidden' })],
      {},
    )
    expect(plan.reasons).toEqual({ 'no source link': 2, 'held for review': 1, 'not live on Shopify': 1 })
    expect(plan.counts).toEqual({ activate: 1, stayDraft: 3, alreadyActive: 0, archived: 0 })
    expect(plan.activate).toEqual([3])
  })

  it('every reason it can give is in the list the screen shows', () => {
    expect([...STAY_DRAFT_REASONS]).toEqual([
      'no reference or name',
      'no brand',
      'excluded brand',
      'no source link',
      'held for review',
      'not live on Shopify',
    ])
  })
})

describe('the words of the rule it borrows (src/domain/rules/activation.ts, Person B)', () => {
  // If Person B rewords a message, this fails and the mapping is fixed here, not silently turned into "held for review".
  it.each<[StayDraftReason, Parameters<typeof missingForActivation>[0]]>([
    ['no reference or name', { title: null, reference: null, brandHandle: 'x', sourceUrl: 'https://example.com/a' }],
    ['no brand', { title: 'a', reference: 'b', brandHandle: '', sourceUrl: 'https://example.com/a' }],
    ['excluded brand', { title: 'a', reference: 'b', brandHandle: 'graham', sourceUrl: 'https://example.com/a' }],
    ['no source link', { title: 'a', reference: 'b', brandHandle: 'x', sourceUrl: null }],
    ['held for review', { title: 'a', reference: 'b', brandHandle: 'x', sourceUrl: 'https://example.com/a', holds: ['why'] }],
  ])('%s', (reason, input) => {
    expect(missingForActivation(input).length).toBeGreaterThan(0)
    const handle = input.brandHandle ?? ''
    const plan = planBatch(
      { handle },
      [watch(1, { title: input.title, reference: input.reference, sourceUrl: input.sourceUrl, holds: input.holds ?? [] })],
      {},
    )
    expect(plan.stayDraft[0]?.reasons).toEqual([reason])
  })
})

describe('an excluded brand', () => {
  it('keeps every watch draft: the brand flag', () => {
    const plan = planBatch({ handle: 'sample-atelier', excluded: true }, [watch(1), watch(2)], {})
    expect(plan.activate).toEqual([])
    expect(plan.stayDraft.map((s) => s.reasons)).toEqual([['excluded brand'], ['excluded brand']])
  })

  it('keeps every watch draft: a brand on the owner\'s excluded list', () => {
    const plan = planBatch({ handle: 'graham' }, [watch(1)], {})
    expect(plan.activate).toEqual([])
    expect(plan.stayDraft[0].reasons).toEqual(['excluded brand'])
  })

  it('gives the brand flag no way round, even with the Shopify box ticked', () => {
    expect(planBatch({ handle: 'x', excluded: true }, [watch(1)], { includeNotLive: true }).activate).toEqual([])
  })
})

describe('"include records that were not live on Shopify"', () => {
  const watches = [watch(1, { shopifyVisibility: 'hidden' }), watch(2, { shopifyVisibility: 'unknown' }), watch(3, { shopifyVisibility: 'live' })]

  it('is off by default: a hidden or unknown watch stays draft', () => {
    for (const options of [{}, { includeNotLive: false }]) {
      expect(planBatch(brand, watches, options).activate).toEqual([3])
    }
  })

  it('when ticked, lets them go active', () => {
    expect(planBatch(brand, watches, { includeNotLive: true }).activate).toEqual([1, 2, 3])
  })

  it('never lets a ticked box override a missing link or a hold', () => {
    const plan = planBatch(
      brand,
      [watch(1, { shopifyVisibility: 'hidden', sourceUrl: null }), watch(2, { shopifyVisibility: 'hidden', holds: ['x'] })],
      { includeNotLive: true },
    )
    expect(plan.activate).toEqual([])
    expect(plan.stayDraft.map((s) => s.reasons)).toEqual([['no source link'], ['held for review']])
  })

  it('does not hold a watch made by hand, which never was on Shopify', () => {
    expect(planBatch(brand, [watch(1, { shopifyVisibility: null }), watch(2, { shopifyVisibility: undefined })], {}).activate).toEqual([1, 2])
  })
})

describe('a second run activates nothing more', () => {
  it('leaves an active watch alone and counts it', () => {
    const plan = planBatch(brand, [watch(1, { status: 'active' }), watch(2)], {})
    expect(plan.activate).toEqual([2])
    expect(plan.alreadyActive).toEqual([1])
    expect(plan.counts).toEqual({ activate: 1, stayDraft: 0, alreadyActive: 1, archived: 0 })
  })

  it('plans nothing when every watch is already active', () => {
    const plan = planBatch(brand, [watch(1, { status: 'active' }), watch(2, { status: 'active' })], {})
    expect(plan.activate).toEqual([])
    expect(plan.counts.alreadyActive).toBe(2)
  })

  it('an active watch is not told off for something it lacks now: it is already live and not this run\'s to change', () => {
    const plan = planBatch(brand, [watch(1, { status: 'active', sourceUrl: null })], {})
    expect(plan.stayDraft).toEqual([])
    expect(plan.alreadyActive).toEqual([1])
  })

  it('never brings an archived watch back', () => {
    const plan = planBatch(brand, [watch(1, { status: 'archived' }), watch(2)], { includeNotLive: true })
    expect(plan.activate).toEqual([2])
    expect(plan.archived).toEqual([1])
    expect(plan.counts.archived).toBe(1)
  })

  it('counts a watch once when it appears twice', () => {
    const plan = planBatch(brand, [watch(1), watch(1), watch(2, { sourceUrl: null }), watch(2, { sourceUrl: null })], {})
    expect(plan.activate).toEqual([1])
    expect(plan.stayDraft).toHaveLength(1)
  })

  it('treats a watch with no status as a draft', () => {
    expect(planBatch(brand, [watch(1, { status: undefined })], {}).activate).toEqual([1])
  })
})

describe('what the plan hands back', () => {
  it('the counts always add up to the watches given (each one once)', () => {
    const watches = [
      watch(1),
      watch(2, { sourceUrl: null }),
      watch(3, { status: 'active' }),
      watch(4, { status: 'archived' }),
      watch(5, { shopifyVisibility: 'hidden' }),
    ]
    const { counts } = planBatch(brand, watches, {})
    expect(counts.activate + counts.stayDraft + counts.alreadyActive + counts.archived).toBe(watches.length)
  })

  it('does not change what it was given', () => {
    const watches = [watch(1, { holds: ['x'] }), watch(2)]
    const copy = structuredClone(watches)
    planBatch(brand, watches, {})
    expect(watches).toEqual(copy)
  })

  it('holds only ids and reasons, never the watch text', () => {
    const plan = planBatch(brand, [watch(1, { sourceUrl: null, title: 'Secret model name' })], {})
    expect(JSON.stringify(plan)).not.toContain('Secret model name')
  })
})

describe('canActivateBrands', () => {
  it.each([
    ['owner', true],
    ['editor', false],
    ['sales', false],
    ['system', false],
    [null, false],
    [undefined, false],
    ['admin', false],
    ['Owner', false],
  ])('%s -> %s', (role, expected) => {
    expect(canActivateBrands(role as never)).toBe(expected)
  })
})
