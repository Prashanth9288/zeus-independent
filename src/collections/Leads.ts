import type { CollectionConfig } from 'payload'

import { leadReaders, ownerOnly } from './evidence-access'

// B-1.5 (PRD 7.3): an enquiry or sell click, and later a name and contact (personal data). Owner and sales only;
// only the owner deletes one (a removal request). B-2.2 stores the clicks from the server.
export const Leads: CollectionConfig = {
  slug: 'leads',
  admin: { useAsTitle: 'code', defaultColumns: ['code', 'type', 'createdAt', 'assignedTo'] },
  access: { read: leadReaders, create: leadReaders, update: leadReaders, delete: ownerOnly },
  fields: [
    { name: 'type', type: 'select', options: ['enquiry', 'sell'], required: true },
    { name: 'code', type: 'text', required: true, index: true },
    { name: 'watch', type: 'relationship', relationTo: 'watches', index: true },
    { name: 'brand', type: 'relationship', relationTo: 'brands', index: true },
    { name: 'page', type: 'text' },
    { name: 'country', type: 'text' },
    { name: 'currency', type: 'text' },
    { name: 'utmSource', type: 'text' },
    { name: 'name', type: 'text' },
    { name: 'contact', type: 'text' },
    { name: 'consentAt', type: 'date' },
    { name: 'assignedTo', type: 'relationship', relationTo: 'users' },
  ],
}
