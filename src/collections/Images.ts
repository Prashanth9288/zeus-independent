import type { Access, CollectionConfig, CollectionSlug } from 'payload'

import { can } from '../access/roles'

// A-1.3 stand-in (guide section 4.4, 6.3): the photos table with its full field list. A-1.7 finishes it (the
// link-check hook, the take-down service, the two admin components registered by file path) and removes the cast
// below; the field names never change. Pixels are never stored: only the link, the credit and the permission state.
//
// 'watches' and 'brands' are Person B's tables (B-1.3). Until B-1.3 regenerates src/payload-types.ts, Payload's
// CollectionSlug type does not know them, so the two names are cast once here. This table is not part of
// payload.config.ts yet: B-1.3's src/collections/index.ts joins registry-a.ts with B's list.
const WATCHES = 'watches' as unknown as CollectionSlug
const BRANDS = 'brands' as unknown as CollectionSlug

const readers: Access = ({ req }) => can(req.user?.role, 'catalogue:read')
const writers: Access = ({ req }) => can(req.user?.role, 'catalogue:write')
// A take-down sets permission to removed_on_request and keeps the record (R9, A-1.7); nobody deletes a photo row.
const nobody: Access = () => false

export const Images: CollectionConfig = {
  slug: 'images',
  labels: { singular: 'Photo', plural: 'Photos' },
  admin: { useAsTitle: 'url', defaultColumns: ['url', 'watch', 'brand', 'position', 'permission'] },
  access: { read: readers, create: writers, update: writers, delete: nobody },
  fields: [
    { name: 'watch', type: 'relationship', relationTo: WATCHES, required: true },
    { name: 'brand', type: 'relationship', relationTo: BRANDS, required: true },
    // A cdn.shopify.com address (rule image-link.ts, checked on save by A-1.7).
    { name: 'url', type: 'text', required: true },
    { name: 'position', type: 'number', required: true, defaultValue: 0, min: 0 },
    { name: 'alt', type: 'text' },
    // R9: a photo is shown only with permission, a credit line and a source link (src/domain/rules/image-rights.ts).
    { name: 'credit', type: 'text' },
    { name: 'sourceUrl', type: 'text' },
    {
      name: 'permission',
      type: 'select',
      required: true,
      // Fail closed: a photo nobody has cleared is never shown. A-1.7 and AP-25 decide how copied photos are marked.
      defaultValue: 'not_cleared',
      options: [
        { label: 'Public, credited', value: 'public_credited' },
        { label: 'Cleared', value: 'cleared' },
        { label: 'Not cleared', value: 'not_cleared' },
        { label: 'Removed on request', value: 'removed_on_request' },
      ],
    },
    // The photo is shown filling its frame rather than fitted inside it.
    { name: 'fillFrame', type: 'checkbox', defaultValue: false },
  ],
}
