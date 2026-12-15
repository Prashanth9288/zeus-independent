import type { CollectionConfig } from 'payload'

import { catalogueRead, catalogueWrite } from './catalogue-access'

// B-1.3: an old brand or watch address and where it now points. B-1.6 writes these when a handle changes (the
// pure rule redirectChanges in src/domain/rules/redirects.ts); B-2.3 serves them. Document locking stays on.
export const Redirects: CollectionConfig = {
  slug: 'redirects',
  admin: { useAsTitle: 'from', defaultColumns: ['kind', 'from', 'to'] },
  access: { read: catalogueRead, create: catalogueWrite, update: catalogueWrite, delete: catalogueWrite },
  fields: [
    { name: 'kind', type: 'select', options: ['brand', 'watch'], required: true },
    { name: 'from', type: 'text', required: true, index: true },
    { name: 'to', type: 'text', required: true },
  ],
}
