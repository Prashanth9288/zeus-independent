import type { CollectionConfig } from 'payload'

import { signedInStaff, sourceWriters } from './evidence-access'

// B-1.5: the places importers may read (Person A's importers read this list), with the robots note and a daily limit.
// Kept by the owner and editors; the importer reads it and never changes it.
export const Sources: CollectionConfig = {
  slug: 'sources',
  admin: { useAsTitle: 'name' },
  access: { read: signedInStaff, create: sourceWriters, update: sourceWriters, delete: sourceWriters },
  fields: [
    { name: 'name', type: 'text', required: true, unique: true },
    { name: 'url', type: 'text', required: true },
    { name: 'robotsNote', type: 'textarea' },
    { name: 'dailyLimit', type: 'number', min: 0 },
  ],
}
