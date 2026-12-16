import type { CollectionConfig } from 'payload'

import { sourceLink } from '../hooks/check-evidence'
import { catalogueWriters, signedInStaff } from './evidence-access'

// B-1.5 (D6): one observed price (auction, dealer listing, brand list price). Staff only: never shown on a page.
export const PricePoints: CollectionConfig = {
  slug: 'price-points',
  access: { read: signedInStaff, create: catalogueWriters, update: catalogueWriters, delete: catalogueWriters },
  fields: [
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true, index: true },
    { name: 'kind', type: 'select', options: ['auction', 'dealer_listing', 'brand_list_price'], required: true },
    { name: 'amountUsd', type: 'number', required: true, min: 0 },
    { name: 'date', type: 'date', required: true },
    { name: 'sourceUrl', type: 'text', required: true, validate: sourceLink },
  ],
}
