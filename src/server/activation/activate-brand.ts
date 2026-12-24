import { canActivateBrands, planBatch, type BatchPlan, type PlannerWatch, type PlanOptions } from '../../domain/rules/activation-batch'
import { isBlockedBrand } from '../../domain/rules/brand-policy'

// A-1.13 (PRD 7.4, guide 14.3 and 14.4): preview and activate one brand. Only the owner may do either, and an excluded
// brand is refused before anything changes. The brand is activated first, then each complete watch, as the signed-in
// owner with access rules on, so the save-time rules (B-1.6) and the audit log (B-1.7) see who did it. A second run
// activates nothing more, and a run that stopped halfway is finished by pressing the button again.
//
// The names of the fields read below (status, excluded, handle on a brand; title, reference, sourceUrl, holdReasons,
// status, shopifyVisibility on a watch; brand on a watch) are the names in team/contracts/data-model.md (B-1.3). Every
// one is read in toPlannerWatch / readBrand below and nowhere else.

export type ActingUser = { id: number | string; email?: string | null; role?: string | null }

export type BrandDoc = {
  id: number | string
  handle: string
  status?: 'draft' | 'active' | 'archived' | null
  excluded?: boolean | null
}
export type WatchDoc = {
  id: number | string
  title?: string | null
  reference?: string | null
  sourceUrl?: string | null
  /** The watch's hold reasons, as Person B's table stores them (data-model.md). Any one keeps the watch draft. */
  holdReasons?: string[] | null
  status?: string | null
  shopifyVisibility?: string | null
}

/**
 * The part of Payload's local API this service uses. There is no delete. The route casts the real Payload object to this
 * narrow type once, so the service and its tests depend only on the three calls below.
 */
export interface ActivationPayload {
  findByID(args: {
    collection: 'brands'
    id: number | string
    depth: 0
    disableErrors: true
    user: ActingUser
    overrideAccess: false
  }): Promise<BrandDoc | null>
  find(args: {
    collection: 'watches'
    where: { brand: { equals: number | string } }
    depth: 0
    limit: number
    page: number
    user: ActingUser
    overrideAccess: false
  }): Promise<{ docs: WatchDoc[]; hasNextPage: boolean }>
  update(args: {
    collection: 'brands' | 'watches'
    id: number | string
    data: { status: 'active' }
    depth: 0
    user: ActingUser
    overrideAccess: false
  }): Promise<unknown>
}

export type ActivationOptions = PlanOptions

type Refusal = { ok: false; reason: 'forbidden' | 'brand_not_found' | 'brand_excluded' | 'brand_archived' }
export type PreviewResult =
  | { ok: true; brand: { id: number | string; handle: string; status: string }; plan: BatchPlan }
  | Refusal
export type ActivateResult =
  | {
      ok: true
      brandActivated: boolean
      activated: Array<number | string>
      /** Watches a save rule would not let go active, with the rule's own words. */
      refused: Array<{ id: number | string; message: string }>
      counts: BatchPlan['counts']
      reasons: BatchPlan['reasons']
    }
  | Refusal
  | { ok: false; reason: 'brand_refused'; message: string }
  | { ok: false; reason: 'incomplete'; brandActivated: boolean; activated: Array<number | string>; remaining: number }

const PAGE_SIZE = 100
// 50,000 watches: far more than the catalogue holds. A loop that never ends is worse than an error.
const MAX_PAGES = 500
const MAX_MESSAGE = 300

const VISIBILITY = ['live', 'hidden', 'unknown'] as const
const STATUSES = ['draft', 'active', 'archived'] as const

function readBrand(doc: BrandDoc): { id: number | string; handle: string; status: 'draft' | 'active' | 'archived'; excluded: boolean } {
  const status = STATUSES.find((s) => s === doc.status) ?? 'draft'
  return { id: doc.id, handle: typeof doc.handle === 'string' ? doc.handle : '', status, excluded: doc.excluded === true }
}

/**
 * One stored watch as the planner reads it. Anything odd is read in the cautious direction: a hold that is not text
 * still holds the watch; a status nobody knows is left alone; a visibility nobody knows counts as not live.
 */
function toPlannerWatch(doc: WatchDoc): PlannerWatch {
  const holds = Array.isArray(doc.holdReasons) ? doc.holdReasons.map((hold) => (typeof hold === 'string' ? hold : '')) : []
  const status = doc.status == null ? 'draft' : (STATUSES.find((s) => s === doc.status) ?? 'archived')
  const visibility = doc.shopifyVisibility == null ? null : (VISIBILITY.find((v) => v === doc.shopifyVisibility) ?? 'unknown')
  return {
    id: doc.id,
    title: typeof doc.title === 'string' ? doc.title : null,
    reference: typeof doc.reference === 'string' ? doc.reference : null,
    sourceUrl: typeof doc.sourceUrl === 'string' ? doc.sourceUrl : null,
    holds,
    status,
    shopifyVisibility: visibility,
  }
}

/** Every watch of the brand: page after page until Payload says there is no next one (the first page alone is 10 to 100). */
async function loadWatches(payload: ActivationPayload, brandId: number | string, user: ActingUser): Promise<WatchDoc[]> {
  const docs: WatchDoc[] = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await payload.find({
      collection: 'watches',
      where: { brand: { equals: brandId } },
      depth: 0,
      limit: PAGE_SIZE,
      page,
      user,
      overrideAccess: false,
    })
    docs.push(...result.docs)
    if (!result.hasNextPage) return docs
  }
  throw new Error('A brand has more watches than the activation will read.')
}

type Loaded =
  | { ok: true; brand: ReturnType<typeof readBrand>; plan: BatchPlan }
  | Refusal

async function load(payload: ActivationPayload, brandId: number | string, user: ActingUser | null, options: ActivationOptions): Promise<Loaded> {
  // The route has judged the caller already; this is the second lock, for any other caller of the service.
  if (!user || !canActivateBrands(user.role)) return { ok: false, reason: 'forbidden' }

  const doc = await payload.findByID({ collection: 'brands', id: brandId, depth: 0, disableErrors: true, user, overrideAccess: false })
  if (!doc) return { ok: false, reason: 'brand_not_found' }
  const brand = readBrand(doc)
  // Before anything is read or changed: an excluded brand is never activated, whatever its watches look like.
  if (brand.excluded || isBlockedBrand(brand.handle)) return { ok: false, reason: 'brand_excluded' }
  if (brand.status === 'archived') return { ok: false, reason: 'brand_archived' }

  const watches = await loadWatches(payload, brandId, user)
  const plan = planBatch({ handle: brand.handle, excluded: brand.excluded }, watches.map(toPlannerWatch), options)
  return { ok: true, brand, plan }
}

/** How many watches would go active and how many would stay draft, and why. Writes nothing. */
export async function previewBrandActivation(
  payload: ActivationPayload,
  brandId: number | string,
  user: ActingUser | null,
  options: ActivationOptions = {},
): Promise<PreviewResult> {
  const loaded = await load(payload, brandId, user, options)
  if (!loaded.ok) return loaded
  return { ok: true, brand: { id: loaded.brand.id, handle: loaded.brand.handle, status: loaded.brand.status }, plan: loaded.plan }
}

// A save rule (a hook that throws a 4xx error) is a "no" about this record. Anything else is a fault.
function ruleMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const { status, message } = error as { status?: unknown; message?: unknown }
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status >= 500) return null
  const text = typeof message === 'string' ? message.trim() : ''
  return (text === '' ? 'A save rule refused this record.' : text).slice(0, MAX_MESSAGE)
}

/**
 * Activates the brand, then each watch the plan lets go. Safe to run again: it only ever does what is left. A watch
 * a save rule refuses is reported and the rest go on; a fault stops the run and says how far it got.
 */
export async function activateBrand(
  payload: ActivationPayload,
  brandId: number | string,
  user: ActingUser | null,
  options: ActivationOptions = {},
): Promise<ActivateResult> {
  const loaded = await load(payload, brandId, user, options)
  if (!loaded.ok) return loaded
  const { brand, plan } = loaded
  const actor = user as ActingUser // load() returns ok only for a signed-in owner

  const write = (collection: 'brands' | 'watches', id: number | string) =>
    payload.update({ collection, id, data: { status: 'active' }, depth: 0, user: actor, overrideAccess: false })

  let brandActivated = false
  if (brand.status !== 'active') {
    try {
      await write('brands', brandId)
      brandActivated = true
    } catch (error) {
      const message = ruleMessage(error)
      if (message !== null) return { ok: false, reason: 'brand_refused', message }
      return { ok: false, reason: 'incomplete', brandActivated: false, activated: [], remaining: plan.activate.length }
    }
  }

  const activated: Array<number | string> = []
  const refused: Array<{ id: number | string; message: string }> = []
  for (const id of plan.activate) {
    try {
      await write('watches', id)
      activated.push(id)
    } catch (error) {
      const message = ruleMessage(error)
      if (message === null) {
        // A fault, not a rule. Its text can hold a database address, so it is not passed on.
        const remaining = plan.activate.length - activated.length - refused.length
        return { ok: false, reason: 'incomplete', brandActivated, activated, remaining }
      }
      refused.push({ id, message })
    }
  }
  return { ok: true, brandActivated, activated, refused, counts: plan.counts, reasons: plan.reasons }
}
