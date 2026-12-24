import type { CollectionConfig } from 'payload'

import { leadReaders, ownerOnly } from './evidence-access'

// B-1.5 (PRD 7.3): an enquiry or sell click, and later a name and contact (personal data). Owner and sales only;
// only the owner deletes one (a removal request). B-2.2 stores the clicks from the server. B-6.12 adds the quote form's
// rows (type quote: name, country, WhatsApp, email, the consent time and wording version). A field marked
// custom.personal holds a visitor's detail: the audit log records only that it changed, never its value, so the
// retention job (src/server/leads/quote-retention.ts) leaves no copy behind.
export const Leads: CollectionConfig = {
  slug: 'leads',
  admin: { useAsTitle: 'code', defaultColumns: ['code', 'type', 'createdAt', 'assignedTo'] },
  access: { read: leadReaders, create: leadReaders, update: leadReaders, delete: ownerOnly },
  fields: [
    { name: 'type', type: 'select', options: ['enquiry', 'sell', 'quote'], required: true },
    { name: 'code', type: 'text', required: true, index: true },
    { name: 'watch', type: 'relationship', relationTo: 'watches', index: true },
    { name: 'brand', type: 'relationship', relationTo: 'brands', index: true },
    { name: 'page', type: 'text' },
    { name: 'country', type: 'text' },
    { name: 'currency', type: 'text' },
    { name: 'utmSource', type: 'text' },
    { name: 'name', type: 'text', custom: { personal: true } },
    { name: 'contact', type: 'text', custom: { personal: true } },
    { name: 'whatsapp', type: 'text', custom: { personal: true } },
    { name: 'email', type: 'text', custom: { personal: true } },
    // The consent record: written only by the quote route, which skips the access rules; nobody sets it by hand.
    { name: 'consentAt', type: 'date', access: { create: () => false, update: () => false } },
    { name: 'consentWording', type: 'text', access: { create: () => false, update: () => false } },
    { name: 'assignedTo', type: 'relationship', relationTo: 'users' },
  ],
}
