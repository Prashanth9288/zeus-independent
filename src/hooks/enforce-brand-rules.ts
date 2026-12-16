import { APIError, type CollectionAfterChangeHook, type CollectionBeforeChangeHook, type PayloadRequest, type Where } from 'payload'

import { isBlockedBrand, mayHaveStockLink, resolveAdsExcluded } from '../domain/rules/brand-policy'
import { badgeProblems } from '../domain/rules/under-retail'
import { isOwner } from './handle-lock'


/**
 * B-1.6 (R2, R3, R5, D7, D11, PRD 7.4; plan v2 Task 8 step 4): the brand rules on every save. The rules themselves
 * are the pure functions in src/domain/rules; this hook only applies them and refuses with their message.
 * Payload has already replaced any field the account may not write with the stored value (or the default on create).
 */
export const enforceBrandRules: CollectionBeforeChangeHook = ({ data, originalDoc, operation, req }) => {
  const stored = operation === 'update' ? originalDoc : undefined
  const next = { ...(stored ?? {}), ...data }
  const handle = String(next.handle ?? '')

  if (next.status === 'active' && stored?.status !== 'active' && req.user && !isOwner(req)) {
    throw new APIError('only the owner can make this live', 403)
  }
  if (next.excluded === true && stored?.excluded !== true) data.status = 'archived'
  else if (next.excluded === true && next.status === 'active') {
    throw new APIError('this brand is excluded, so it cannot be active', 400)
  }
  // R5: a blocked brand is never created, never given a blocked handle and never live. One loaded before it was
  // blocked can still be saved offline, so the owner can always archive or exclude it (its watches go with it).
  const blockedNow = operation === 'create' || handle !== stored?.handle || (data.status ?? next.status) === 'active'
  if (isBlockedBrand(handle) && blockedNow) {
    throw new APIError('this brand is excluded: it is never imported or shown', 400)
  }
  data.adsExcluded = resolveAdsExcluded(handle, typeof next.adsExcluded === 'boolean' ? next.adsExcluded : undefined)
  if (next.inStoreCollectionId && !mayHaveStockLink(handle)) {
    throw new APIError('this brand never gets a stock link (inStoreCollectionId)', 400)
  }
  const badgeOn = next.underRetail === true
  // Every save that keeps the badge on checks it again: the brand's handle and country are inputs too (AP-7).
  if (badgeOn) {
    const problems = badgeProblems(handle, next.underRetailEvidence, new Date(), { country: next.country ?? null })
    if (problems.length > 0) throw new APIError(problems.join('; '), 400)
  }
  return data
}

/**
 * B-1.6 (D7, D11, PRD 7.4): what a brand change means for its watches, in the same transaction. A brand that is not
 * active after the save has no active watches: they go to draft (archived when the brand is excluded). A badge
 * switched off switches the percentages of its watches off.
 */
export const cascadeBrandChanges: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  if (operation !== 'update') return doc
  // Every save that leaves the brand not active sends any live watch of it offline, not only the save that took the
  // brand offline: a watch left live by older data or an overlapping save is caught the next time.
  if (doc.status !== 'active') {
    await cascade(req, doc.id, { status: { equals: 'active' } }, { status: doc.excluded === true ? 'archived' : 'draft' })
  }
  if (previousDoc?.underRetail === true && doc.underRetail !== true) {
    await cascade(req, doc.id, { 'percentClaim.verified': { equals: true } }, { percentClaim: { verified: false } })
  }
  return doc
}

/** Context flag: this watch save only takes the watch offline or switches its percentage off for its brand. */
export const BRAND_CASCADE = 'brandCascade'

// The cascade saves run the watch hooks (handle lock, everActive, audit later) but skip the content checks, which a
// save that only takes something offline cannot make worse. Payload's bulk update reports a watch it could not save
// in `errors` instead of throwing; the brand save then fails too, so nothing is left live behind a brand going away.
async function cascade(req: PayloadRequest, brandId: number | string, match: Where, data: Record<string, unknown>) {
  // Payload writes the context onto the shared request, so the flag is put back afterwards: it must not reach any
  // later save in the same request.
  const before = req.context
  let result
  try {
    result = await req.payload.update({
      collection: 'watches',
      where: { and: [{ brand: { equals: brandId } }, match] },
      data,
      depth: 0,
      overrideAccess: true,
      context: { [BRAND_CASCADE]: true },
      req,
    })
  } finally {
    req.context = before
  }
  if (result.errors.length > 0) {
    const ids = result.errors.map((e) => e.id).join(', ')
    throw new APIError(`these watches of the brand could not be updated, so the brand was not saved: ${ids}`, 400)
  }
}
