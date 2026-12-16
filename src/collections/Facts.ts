import type { CollectionConfig } from 'payload'

import { sourceLink } from '../hooks/check-evidence'
import { catalogueWriters, peopleOnly, signedInStaff } from './evidence-access'

// B-1.5 (R11): a statement about a brand or a watch, with its source link; a person ticks verified after checking it.
export const Facts: CollectionConfig = {
  slug: 'facts',
  admin: { useAsTitle: 'statement' },
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: catalogueWriters },
  fields: [
    { name: 'brand', type: 'relationship', relationTo: 'brands', index: true },
    { name: 'watch', type: 'relationship', relationTo: 'watches', index: true },
    { name: 'statement', type: 'textarea', required: true },
    { name: 'sourceUrl', type: 'text', required: true, validate: sourceLink },
    { name: 'verified', type: 'checkbox', defaultValue: false, access: peopleOnly },
  ],
}
