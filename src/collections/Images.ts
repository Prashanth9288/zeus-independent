import type { Access, CollectionConfig, CollectionSlug } from 'payload'

import { can } from '../access/roles'
import { checkImageLink } from '../hooks/check-image-link'

// The photos table (guide section 4.4, 6.3), finished by A-1.7: the link-check hook runs on save, and the two admin
// components made by A-1.3 are registered on it by file path (contract C8). The field names never change. Pixels are
// never stored: only the link, the credit and the permission state.
//
// 'watches' and 'brands' are Person B's tables (B-1.3). Until B-1.3 regenerates src/payload-types.ts, Payload's
// CollectionSlug type does not know them, so the two names are cast once here (A-1.7 cannot remove the cast before
// that). This table is not part of payload.config.ts yet: B-1.3's src/collections/index.ts joins registry-a.ts with
// B's list; after that, `pnpm generate:importmap` adds the two components below to the import map.
const WATCHES = 'watches' as unknown as CollectionSlug
const BRANDS = 'brands' as unknown as CollectionSlug

const readers: Access = ({ req }) => can(req.user?.role, 'catalogue:read')
const writers: Access = ({ req }) => can(req.user?.role, 'catalogue:write')
// A take-down sets permission to removed_on_request and keeps the record (R9, A-1.7); nobody deletes a photo row.
const nobody: Access = () => false

export const Images: CollectionConfig = {
  slug: 'images',
  labels: { singular: 'Photo', plural: 'Photos' },
  admin: {
    useAsTitle: 'url',
    defaultColumns: ['url', 'watch', 'brand', 'position', 'permission'],
    components: {
      edit: {
        // Registered by file path; A-1.8 replaced what is inside this file and never moved it (C8). The upload panel is
        // a field in the form (below): it is far taller than the 44 px row these controls sit in.
        beforeDocumentControls: ['/components/admin/TakeDownButton#TakeDownButton'],
      },
    },
  },
  access: { read: readers, create: writers, update: writers, delete: nobody },
  // A new or changed link is saved only if Shopify answers it with an image; an unchanged link is not asked again.
  hooks: { beforeChange: [checkImageLink] },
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
    // A-2.7: the upload panel. A 'ui' field stores nothing (no column, no migration). It sits after the fields it reads.
    {
      name: 'photoUploader',
      type: 'ui',
      admin: { disableListColumn: true, components: { Field: '/components/admin/PhotoUploader#PhotoUploader' } },
    },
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
