import { missingForActivation } from './activation'
import type { ShopifyVisibility } from './handle'

// A-1.13 (PRD 7.4, rule R11, decisions D7 and D11): which watches of a brand go active, and which stay draft with
// their reasons. A pure rule: no database, no Payload, so the planner is tested without either. What a single watch
// needs before it can go live is Person B's rule (missingForActivation, activation.ts); this file only adds the
// batch-level parts: the owner's choice about records that were not live on Shopify, and what to leave alone.

/** Every reason a watch can stay draft, in the order the screen lists them. */
export const STAY_DRAFT_REASONS = [
  'no reference or name',
  'no brand',
  'excluded brand',
  'no source link',
  'held for review',
  'not live on Shopify',
] as const
export type StayDraftReason = (typeof STAY_DRAFT_REASONS)[number]

export type PlannerBrand = { handle: string; excluded?: boolean }
export type PlannerWatch = {
  id: number | string
  title: string | null
  reference: string | null
  sourceUrl: string | null
  holds?: string[] | null
  status?: 'draft' | 'active' | 'archived' | null
  /** Where the record stood on Shopify. Null or missing: made by hand, never on Shopify. */
  shopifyVisibility?: ShopifyVisibility | null
}
export type PlanOptions = {
  /** The owner's box "include records that were not live on Shopify". Off unless ticked. */
  includeNotLive?: boolean
}

export type BatchPlan = {
  /** Watches that go active, in the order they were given. */
  activate: Array<number | string>
  /** Watches that stay draft, with every reason each one has. */
  stayDraft: Array<{ id: number | string; reasons: StayDraftReason[] }>
  /** Already active: left alone, so a second run activates nothing more. */
  alreadyActive: Array<number | string>
  /** Archived: left alone, never brought back by this button. */
  archived: Array<number | string>
  counts: { activate: number; stayDraft: number; alreadyActive: number; archived: number }
  /** For each reason, how many draft watches have it. A watch with two reasons is counted under both. */
  reasons: Partial<Record<StayDraftReason, number>>
}

/** Only the owner activates a brand (guide 14.3). Written here so the endpoint and the button use one rule. */
export function canActivateBrands(role: string | null | undefined): boolean {
  return role === 'owner'
}

// Person B's messages from missingForActivation, in the words the owner reads. Anything it says that is not one of the
// first four is the text of a hold (rule D7), which is "held for review". tests/unit/activation/activation-batch.test.ts
// feeds each defect to B's rule, so a reworded message there fails the test instead of changing a reason silently.
const BORROWED: Record<string, StayDraftReason> = {
  'reference or name': 'no reference or name',
  brand: 'no brand',
  'brand is excluded': 'excluded brand',
  'source URL': 'no source link',
}

export function planBatch(brand: PlannerBrand, watches: readonly PlannerWatch[], options: PlanOptions = {}): BatchPlan {
  const plan: BatchPlan = {
    activate: [],
    stayDraft: [],
    alreadyActive: [],
    archived: [],
    counts: { activate: 0, stayDraft: 0, alreadyActive: 0, archived: 0 },
    reasons: {},
  }
  const seen = new Set<number | string>()

  for (const watch of watches) {
    // The same watch twice in the list is still one watch.
    if (seen.has(watch.id)) continue
    seen.add(watch.id)

    if (watch.status === 'active') {
      plan.alreadyActive.push(watch.id)
      continue
    }
    if (watch.status === 'archived') {
      plan.archived.push(watch.id)
      continue
    }

    // The brand is judged as it will be once it is active: it is activated first, so no brandStatus is passed here.
    const found = new Set<StayDraftReason>()
    for (const message of missingForActivation({
      title: watch.title,
      reference: watch.reference,
      brandHandle: brand.handle,
      brandExcluded: brand.excluded === true,
      sourceUrl: watch.sourceUrl,
      holds: watch.holds,
    })) {
      found.add(BORROWED[message] ?? 'held for review')
    }
    if (!options.includeNotLive && watch.shopifyVisibility != null && watch.shopifyVisibility !== 'live') {
      found.add('not live on Shopify')
    }

    if (found.size === 0) {
      plan.activate.push(watch.id)
      continue
    }
    const reasons = STAY_DRAFT_REASONS.filter((reason) => found.has(reason))
    plan.stayDraft.push({ id: watch.id, reasons })
    for (const reason of reasons) plan.reasons[reason] = (plan.reasons[reason] ?? 0) + 1
  }

  plan.counts = {
    activate: plan.activate.length,
    stayDraft: plan.stayDraft.length,
    alreadyActive: plan.alreadyActive.length,
    archived: plan.archived.length,
  }
  return plan
}
