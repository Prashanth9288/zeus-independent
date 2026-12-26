import type { Access, FieldAccess } from 'payload'

import { can } from '../access/roles'

// B-1.3: the access every catalogue table states for itself (ADM-1, ADM-7). Nobody signed in reads anything through
// the API; the public pages read through the page-data layer (src/server/queries, B-2.3).
export const catalogueRead: Access = ({ req }) => can(req.user?.role, 'catalogue:read')
export const catalogueWrite: Access = ({ req }) => can(req.user?.role, 'catalogue:write')
// B-1.6 (D11): redirect rows keep old public addresses pointing at the right record, so only the owner writes one
// by hand; the handle lock writes them itself (with overrideAccess) when the owner renames a record.
export const ownerWrite: Access = ({ req }) => can(req.user?.role, 'brand-flags:write')
// Brands and watches are archived, never deleted (an archived record keeps its address and its redirects).
export const never: Access = () => false

// Owner-only fields (adsExcluded, underRetail, underRetailEvidence, percentClaim, excluded): everyone who reads
// the table sees them; only the owner sets them. For anyone else Payload drops the value, so the default stays.
export const ownerFlag: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req }) => can(req.user?.role, 'brand-flags:write'),
  update: ({ req }) => can(req.user?.role, 'brand-flags:write'),
}

// B-1.6 (plan v2 Task 8 step 4): where a record came from (sourceHandle, shopifyVisibility, shopifySource) and why it
// is held (holdReasons). Set when the owner or the importer account creates the record; changed afterwards only by
// the owner. For anyone else Payload keeps the stored value (or the default on create). Brands use importerFills
// below for the three source fields. A brand's tier follows this rule too (issue 96, 26 Dec 2026): the store's tier
// names come over with the import, and a tier the owner changed or cleared is never set again by a later import.
export const importerRecorded: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req }) => can(req.user?.role, 'brand-flags:write') || req.user?.role === 'system',
  update: ({ req }) => can(req.user?.role, 'brand-flags:write'),
}

// B-1.6 follow-up for A-1.12 (review of PR #61): where a brand came from (sourceHandle, shopifyVisibility,
// shopifySource). Like importerRecorded, except that the importer account may also fill the field on an existing brand
// while all of these hold, so the brand loader never needs overrideAccess:
// - the stored value is still empty (Payload passes the stored record as doc, so a value already stored when the
//   importer saves is never overwritten; Payload takes no row lock, so an owner save landing between that read and
//   the write is the one narrow race left);
// - the brand has never been active (everActive): a brand that has been live belongs to the owner, and clearing a
//   field on it really detaches it from the import;
// - sourceHandle is filled only with the brand's own handle: a different Shopify handle on a hand-made brand waits
//   for the owner, so a wrong line cannot claim the record for another brand.
// Without a stored record (Payload's admin permission preview) the importer gets no fill right. holdReasons keeps
// importerRecorded: a hold the owner cleared must not come back with the next import. Watches keep importerRecorded
// for all four fields until a watch loader needs to fill them.
type SourceField = 'sourceHandle' | 'shopifyVisibility' | 'shopifySource'
const isEmpty = (value: unknown) => value === null || value === undefined || value === ''
export const importerFills = (field: SourceField): { create: FieldAccess; update: FieldAccess } => ({
  create: importerRecorded.create,
  update: ({ req, doc, siblingData }) => {
    if (can(req.user?.role, 'brand-flags:write')) return true
    if (req.user?.role !== 'system' || !doc) return false
    const stored = doc as Record<string, unknown>
    if (stored.everActive === true || !isEmpty(stored[field])) return false
    return field !== 'sourceHandle' || (siblingData as Record<string, unknown> | undefined)?.sourceHandle === stored.handle
  },
})
