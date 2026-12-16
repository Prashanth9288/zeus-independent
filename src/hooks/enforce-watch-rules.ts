import { APIError, type CollectionAfterChangeHook, type CollectionBeforeChangeHook } from 'payload'

import { missingForActivation } from '../domain/rules/activation'
import { percentClaimProblems, type PercentClaim } from '../domain/rules/under-retail'
import { isWebLink } from '../domain/rules/web-link'
import { BRAND_CASCADE } from './enforce-brand-rules'
import { isOwner } from './handle-lock'

const idOf = (value: unknown): number | string | null =>
  value && typeof value === 'object' && 'id' in value ? (value as { id: number | string }).id : ((value as number | string | null) ?? null)
const day = (value: unknown): string | null => (typeof value === 'string' ? value.slice(0, 10) : value instanceof Date ? value.toISOString().slice(0, 10) : null)
const CLAIM_FIELDS = ['percent', 'reference', 'mrp', 'comparedPrice', 'currency', 'mrpUrl', 'comparedUrl'] as const
const sameClaim = (a?: PercentClaim | null, b?: PercentClaim | null): boolean =>
  CLAIM_FIELDS.every((f) => (a?.[f] ?? null) === (b?.[f] ?? null)) &&
  day(a?.checkedOn) === day(b?.checkedOn) &&
  (a?.verified === true) === (b?.verified === true)

/**
 * B-1.6 (R11, D7, D11, PRD 7.4; plan v2 Task 8 step 4): the watch rules on every save. Only the owner makes a watch
 * live; every save that leaves a watch active needs missingForActivation (with its brand's status and exclusion and
 * its own holds) to be empty; a percentage switched on or changed needs percentClaimProblems to be empty, and goes
 * off when the reference or the brand changes; a retail price needs its source link.
 */
export const enforceWatchRules: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const stored = operation === 'update' ? originalDoc : undefined
  const next = { ...(stored ?? {}), ...data }

  if (next.status === 'active' && stored?.status !== 'active' && req.user && !isOwner(req)) {
    throw new APIError('only the owner can make this live', 403)
  }
  const brandId = idOf(next.brand)
  const brand =
    brandId === null ? null : await req.payload.findByID({ collection: 'brands', id: brandId, depth: 0, overrideAccess: true, req })

  const moved = stored !== undefined && (idOf(stored.brand) !== brandId || (stored.reference ?? null) !== (next.reference ?? null))
  if (moved && next.percentClaim?.verified === true) {
    data.percentClaim = { ...next.percentClaim, verified: false }
    next.percentClaim = data.percentClaim
  }
  // A save made by the brand cascade only takes the watch offline or its percentage off; it cannot make anything
  // worse, so older data that breaks a later content rule never keeps a watch live behind its brand.
  if (req.context?.[BRAND_CASCADE] === true) return data

  const claim: PercentClaim | undefined = next.percentClaim
  if (claim?.verified === true && !sameClaim(claim, stored?.percentClaim)) {
    const problems = percentClaimProblems({
      brandHandle: brand?.handle ?? '',
      brandUnderRetail: brand?.underRetail === true,
      watchReference: next.reference ?? null,
      claim,
      brandCountry: brand?.country ?? null,
    })
    if (problems.length > 0) throw new APIError(problems.join('; '), 400)
  }

  if ((next.retailPriceUsd != null || next.retailPriceOriginal != null) && !isWebLink(next.retailSourceUrl)) {
    throw new APIError('a retail price needs its source link (retailSourceUrl, a full web address)', 400)
  }

  if (next.status === 'active') {
    const missing = missingForActivation({
      title: next.title ?? null,
      reference: next.reference ?? null,
      brandHandle: brand?.handle ?? null,
      brandExcluded: brand?.excluded === true,
      brandStatus: brand?.status,
      sourceUrl: next.sourceUrl ?? null,
      holds: next.holdReasons ?? null,
    })
    if (missing.length > 0) throw new APIError(`this watch cannot be active: ${missing.join('; ')}`, 400)
  }
  return data
}

/**
 * B-1.6 (D11): the brand is read again after the watch row is written, in the same transaction. A save that overlaps
 * the brand going offline waits for that brand save's row locks, so by now it sees the brand as committed; if the
 * brand is no longer live, the save is undone instead of leaving the watch live behind it.
 */
export const confirmWatchBrandLive: CollectionAfterChangeHook = async ({ doc, req }) => {
  if (doc.status !== 'active' || req.context?.[BRAND_CASCADE] === true) return doc
  const brand = await req.payload.findByID({ collection: 'brands', id: idOf(doc.brand) as number, depth: 0, overrideAccess: true, req })
  if (brand.status !== 'active' || brand.excluded === true) {
    throw new APIError('this watch cannot be active: brand is not active', 400)
  }
  return doc
}
