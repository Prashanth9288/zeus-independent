import { APIError, type CollectionBeforeChangeHook, type CollectionConfig } from 'payload'

import { can } from '../access/roles'
import { catalogueWriters, nobody, signedInStaff } from './evidence-access'

// Contract C10 (team/contracts/data-model.md): exactly these six. A run whose difference is empty goes straight to
// 'applied'. A brand 'needs owner data' exactly when its latest run is 'blocked' (no field on Brands).
export const IMPORT_RUN_STATUSES = ['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied'] as const

// B-5.6 (AP-35): a person approves each run. Only the owner or an editor ('catalogue:write' and 'admin:login') may set
// a run to 'approved', and only a run that waits for approval: not the importer (it may write this table, but
// contract C10 says it never sets 'approved'), not a server script with no one signed in, and no run is created
// approved. A save that leaves the status as it was is not an approval, so anyone who may write the row may still move
// an approved run on (the importer sets it to 'applied', or back to 'pending_approval' with a new difference).
export const onlyAPersonApproves: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  const before = (originalDoc as { status?: string } | undefined)?.status
  const after = (data as { status?: string } | undefined)?.status ?? before
  if (after !== 'approved' || before === 'approved') return data
  const role = req.user?.role
  if (!(can(role, 'catalogue:write') && can(role, 'admin:login'))) {
    throw new APIError('Only a person (the owner or an editor) approves an import run (AP-35).', 403, undefined, true)
  }
  if (before !== 'pending_approval') throw new APIError('Only a run waiting for approval can be approved.', 409, undefined, true)
  return data
}

// B-1.5: one import of one brand from one source. Person A's importers write it; it is never deleted.
export const ImportRuns: CollectionConfig = {
  slug: 'import-runs',
  admin: { defaultColumns: ['brand', 'source', 'status', 'startedAt'] },
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: nobody },
  hooks: { beforeChange: [onlyAPersonApproves] },
  fields: [
    { name: 'brand', type: 'relationship', relationTo: 'brands', index: true },
    { name: 'source', type: 'relationship', relationTo: 'sources', index: true },
    { name: 'startedAt', type: 'date', required: true, admin: { date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'finishedAt', type: 'date', admin: { date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'status', type: 'select', options: [...IMPORT_RUN_STATUSES], required: true, index: true },
    { name: 'diff', type: 'json' },
    // Contract C8: the import preview (B-1.4 stand-in, B-5.6 real), by its fixed path. Shows; stores nothing.
    { name: 'preview', type: 'ui', admin: { components: { Field: '/components/admin/ImportPreview#ImportPreview' } } },
  ],
}
