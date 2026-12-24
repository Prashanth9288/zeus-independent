import type { CollectionConfig } from 'payload'

import { nobody, signedInStaff } from './evidence-access'

// B-5.4 (PRD ADM-8): what the link check (src/server/monitoring/link-check.ts) last found for each photo and source
// address: one row per address, with its state, the HTTP status and when it was checked. The stale-data report reads
// it. Only the link-check job writes it (server-side); nobody creates, edits or deletes a row through the API or the
// admin, so a broken link cannot be ticked away by hand: it goes away when the next check finds it working, or when
// the catalogue no longer holds the address (the job then removes its row).
export const LinkChecks: CollectionConfig = {
  slug: 'link-checks',
  admin: {
    useAsTitle: 'url',
    defaultColumns: ['url', 'kind', 'state', 'status', 'lastChecked'],
    description: 'Written by the daily link check. Read-only.',
  },
  access: { read: signedInStaff, create: nobody, update: nobody, delete: nobody },
  disableDuplicate: true,
  // Not audited (src/hooks/audit.ts): only the job writes it, and every run changes every row's lastChecked.
  custom: { audit: false },
  defaultSort: '-lastChecked',
  fields: [
    { name: 'url', type: 'text', required: true, unique: true, index: true, admin: { readOnly: true } },
    { name: 'kind', type: 'select', options: ['photo', 'source'], required: true, admin: { readOnly: true } },
    { name: 'state', type: 'select', options: ['ok', 'broken', 'blocked'], required: true, index: true, admin: { readOnly: true } },
    { name: 'status', type: 'number', admin: { readOnly: true } },
    { name: 'reason', type: 'text', admin: { readOnly: true } },
    { name: 'lastChecked', type: 'date', required: true, index: true, admin: { readOnly: true } },
  ],
}
