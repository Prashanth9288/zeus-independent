import type { CollectionConfig } from 'payload'

import { catalogueWriters, nobody, signedInStaff } from './evidence-access'

// Contract C10 (team/contracts/data-model.md): exactly these six. A run whose difference is empty goes straight to
// 'applied'. A brand 'needs owner data' exactly when its latest run is 'blocked' (no field on Brands).
export const IMPORT_RUN_STATUSES = ['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied'] as const

// B-1.5: one import of one brand from one source. Person A's importers write it; it is never deleted.
export const ImportRuns: CollectionConfig = {
  slug: 'import-runs',
  admin: { defaultColumns: ['brand', 'source', 'status', 'startedAt'] },
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: nobody },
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
