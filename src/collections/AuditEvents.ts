import type { CollectionConfig } from 'payload'

import { nobody, ownerOnly } from './evidence-access'

// B-1.7 (PRD ADM-6): the audit log. One row per create, edit or delete on every editable table: which table and
// record, what was done, who did it (their email; empty for a script), and each changed field's old and new value
// (`changes`, from diffDocs: secrets are only ever "[hidden]"). When is the row's createdAt.
// Only the audit hook writes rows (src/hooks/audit.ts). Nobody, not even the owner, creates, edits or deletes one
// through the API or the admin. Only the owner reads it: a change to a lead holds that person's name and contact.
export const AuditEvents: CollectionConfig = {
  slug: 'audit-events',
  admin: {
    useAsTitle: 'entity',
    defaultColumns: ['createdAt', 'entity', 'entityId', 'action', 'userEmail'],
    description: 'Every change to every table: who, when, old value and new value. Written automatically; nobody can edit or delete it.',
  },
  access: { read: ownerOnly, create: nobody, update: nobody, delete: nobody },
  disableDuplicate: true,
  defaultSort: '-createdAt',
  fields: [
    { name: 'entity', type: 'text', required: true, index: true, admin: { readOnly: true } },
    { name: 'entityId', type: 'text', required: true, index: true, admin: { readOnly: true } },
    { name: 'action', type: 'select', options: ['create', 'update', 'delete'], required: true, admin: { readOnly: true } },
    { name: 'userEmail', type: 'text', index: true, admin: { readOnly: true } },
    { name: 'changes', type: 'json', admin: { readOnly: true } },
  ],
}
