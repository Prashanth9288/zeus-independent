import type { CollectionConfig } from 'payload'

import { catalogueRead, catalogueWrite } from './catalogue-access'

// B-1.3: a brand's model line. handle is unique: the brand's sourceHandle (or its handle if it was made by hand),
// a hyphen, then the name as a slug. Document locking stays on.
export const WatchCollections: CollectionConfig = {
  slug: 'watch-collections',
  admin: { useAsTitle: 'name', defaultColumns: ['name', 'brand', 'handle'] },
  access: { read: catalogueRead, create: catalogueWrite, update: catalogueWrite, delete: catalogueWrite },
  fields: [
    { name: 'brand', type: 'relationship', relationTo: 'brands', required: true, index: true },
    { name: 'name', type: 'text', required: true },
    { name: 'handle', type: 'text', required: true, unique: true, index: true },
  ],
}
