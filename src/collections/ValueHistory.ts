import type { CollectionConfig } from 'payload'

import { sourceLink } from '../hooks/check-evidence'
import { catalogueWriters, signedInStaff } from './evidence-access'

// B-1.5 (D6): one year's value of a watch, with the link it came from.
export const ValueHistory: CollectionConfig = {
  slug: 'value-history',
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: catalogueWriters },
  fields: [
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true, index: true },
    { name: 'year', type: 'number', required: true },
    { name: 'usd', type: 'number', required: true, min: 0 },
    { name: 'source', type: 'text', required: true, validate: sourceLink },
  ],
}
