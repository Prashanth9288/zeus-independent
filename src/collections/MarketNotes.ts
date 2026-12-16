import type { CollectionConfig } from 'payload'

import { checkMarketNote } from '../hooks/check-evidence'
import { catalogueWriters, signedInStaff } from './evidence-access'

// B-1.5 (plan v2 Task 9, PRD 7.1; R6): a market estimate for one watch, with its source links. Never a selling price.
export const MarketNotes: CollectionConfig = {
  slug: 'market-notes',
  admin: { defaultColumns: ['watch', 'lowUsd', 'highUsd', 'date', 'basis'] },
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: catalogueWriters },
  hooks: { beforeChange: [checkMarketNote] },
  fields: [
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true, index: true },
    { name: 'lowUsd', type: 'number' },
    { name: 'highUsd', type: 'number' },
    { name: 'date', type: 'date', required: true },
    { name: 'basis', type: 'select', options: ['brand_list_price', 'auction_results', 'dealer_listings', 'mixed'], required: true },
    { name: 'sources', type: 'text', hasMany: true },
    { name: 'dataPoints', type: 'number', min: 0 },
    { name: 'position', type: 'select', options: ['above', 'around', 'below'] },
    { name: 'scope', type: 'select', options: ['reference', 'model'] },
  ],
}
