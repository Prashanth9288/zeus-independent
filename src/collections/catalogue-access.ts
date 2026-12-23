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

// Owner-only fields (adsExcluded, underRetail, underRetailEvidence, percentClaim, excluded, tier): everyone who reads
// the table sees them; only the owner sets them. For anyone else Payload drops the value, so the default stays.
export const ownerFlag: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req }) => can(req.user?.role, 'brand-flags:write'),
  update: ({ req }) => can(req.user?.role, 'brand-flags:write'),
}

// B-1.6 (plan v2 Task 8 step 4): where a record came from (sourceHandle, shopifyVisibility, shopifySource) and why it
// is held (holdReasons). Set when the owner or the importer account creates the record; changed afterwards only by
// the owner. For anyone else Payload keeps the stored value (or the default on create).
export const importerRecorded: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req }) => can(req.user?.role, 'brand-flags:write') || req.user?.role === 'system',
  update: ({ req }) => can(req.user?.role, 'brand-flags:write'),
}

// B-1.6 follow-up for A-1.12 (review of PR #61): where a record came from (sourceHandle, shopifyVisibility,
// shopifySource). Like importerRecorded, except that the importer account may also fill the field on an existing
// record while the stored value is still empty, so the loaders never need overrideAccess. Payload passes the stored
// record as doc, so a value the owner saved in the meantime is never overwritten. holdReasons keeps importerRecorded:
// a hold the owner cleared must not come back with the next import.
const isEmpty = (value: unknown) => value === null || value === undefined || value === ''
export const importerFills = (field: 'sourceHandle' | 'shopifyVisibility' | 'shopifySource'): { create: FieldAccess; update: FieldAccess } => ({
  create: importerRecorded.create,
  update: ({ req, doc }) =>
    can(req.user?.role, 'brand-flags:write') || (req.user?.role === 'system' && isEmpty((doc as Record<string, unknown> | undefined)?.[field])),
})
