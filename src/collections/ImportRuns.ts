import { APIError, type CollectionBeforeChangeHook, type CollectionConfig } from 'payload'

import { can } from '../access/roles'
import { diffFingerprint, readDiff, sameJson } from '../server/imports/diff'
import { catalogueWriters, nobody, signedInStaff } from './evidence-access'

// Contract C10 (team/contracts/data-model.md): exactly these six. A run whose difference is empty goes straight to
// 'applied'. A brand 'needs owner data' exactly when its latest run is 'blocked' (no field on Brands).
export const IMPORT_RUN_STATUSES = ['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied'] as const

// B-5.6 (AP-35): a person approves each run, for the difference they were shown.
// - Only the owner or an editor ('catalogue:write' and 'admin:login') may set a run to 'approved': not the importer
//   (it may write this table, but contract C10 says it never sets 'approved'), not a server script with no one signed
//   in.
// - Only a run that waits for approval; no run is created approved.
// - Only through the preview's approve step (src/server/imports/store.ts), which passes IMPORT_APPROVAL in the save's
//   context: the fingerprint of the difference shown and the version of the row read. The admin form's status box,
//   Payload's REST and GraphQL API and a bulk update cannot approve, because they cannot set a save's context.
// - An approved run keeps the difference that was approved: a save that keeps it approved may not change `diff`. The
//   importer still moves it on (to 'applied', or back to 'pending_approval' with a new difference).
export const IMPORT_APPROVAL = 'importApproval'
export type ImportApprovalMarker = { fingerprint: string; updatedAt: string }

const CHANGED = 'The difference changed since it was shown. Reload the import preview and look again.'
const refuse = (message: string, status: 403 | 409): never => {
  throw new APIError(message, status, undefined, true)
}

export const onlyAPersonApproves: CollectionBeforeChangeHook = ({ data, originalDoc, req, context }) => {
  const original = originalDoc as { status?: string; diff?: unknown; updatedAt?: string } | undefined
  const incoming = data as { status?: string; diff?: unknown } | undefined
  const before = original?.status
  const after = incoming?.status ?? before
  const diffGiven = incoming !== undefined && Object.hasOwn(incoming, 'diff')
  if (before === 'approved' && after === 'approved') {
    if (diffGiven && !sameJson(incoming.diff, original?.diff)) {
      refuse('An approved run keeps the difference that was approved. Put it back to waiting for approval with the new one.', 409)
    }
    return data
  }
  if (after !== 'approved') return data
  const role = req.user?.role
  if (!(can(role, 'catalogue:write') && can(role, 'admin:login'))) refuse('Only a person (the owner or an editor) approves an import run (AP-35).', 403)
  if (before !== 'pending_approval') refuse('Only a run waiting for approval can be approved.', 409)
  const marker = (context as Record<string, unknown> | undefined)?.[IMPORT_APPROVAL] as ImportApprovalMarker | undefined
  if (!marker || typeof marker.fingerprint !== 'string' || typeof marker.updatedAt !== 'string') {
    refuse('Approve an import run from its import preview, where its difference is shown.', 403)
  }
  if (original?.updatedAt !== marker?.updatedAt) refuse(CHANGED, 409)
  const shown = readDiff(diffGiven ? incoming.diff : original?.diff)
  if (!shown.ok || diffFingerprint(shown.value) !== marker?.fingerprint) refuse(CHANGED, 409)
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
