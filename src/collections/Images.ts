import type { Access, CollectionConfig, FieldAccess } from 'payload'

import { can } from '../access/roles'
import { checkImageLink } from '../hooks/check-image-link'
import { clearAgain } from '../server/photos/clear-again'
import { canTakeDownPhotos } from '../server/photos/take-down'

// The photos table (guide section 4.4, 6.3), finished by A-1.7: the link-check hook runs on save, and the two admin
// components made by A-1.3 are registered on it by file path (contract C8). The field names never change. Pixels are
// never stored: only the link, the credit and the permission state.
//
// 'watches' and 'brands' are Person B's tables (B-1.3); src/collections/index.ts joins registry-a.ts with B's list.

const readers: Access = ({ req }) => can(req.user?.role, 'catalogue:read')
const writers: Access = ({ req }) => can(req.user?.role, 'catalogue:write')
// A take-down sets permission to removed_on_request and keeps the record (R9, A-1.7); nobody deletes a photo row.
const nobody: Access = () => false

// Issue 120: only the owner decides that a photo may be shown, and only the owner undoes a take-down. Payload drops a
// value these refuse without an error: a new photo then starts as not_cleared, and a stored one keeps its state.
const permissionOwner: FieldAccess = ({ req }) => can(req.user?.role, 'brand-flags:write')
const permissionChange: FieldAccess = ({ req, doc, siblingData }) => {
  if (can(req.user?.role, 'brand-flags:write')) return true
  // The form asks without a new value, which ends in "no", so it shows the field as read only.
  if (!doc || doc.permission === 'removed_on_request') return false
  if (siblingData?.permission === 'not_cleared') return can(req.user?.role, 'catalogue:write')
  return siblingData?.permission === 'removed_on_request' && canTakeDownPhotos(req.user?.role)
}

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
  // A new or changed link is saved only if Shopify answers it with an image; an unchanged link is not asked again. A
  // cleared photo that gets another picture or watch has to be cleared again.
  hooks: { beforeChange: [checkImageLink, clearAgain] },
  fields: [
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true },
    { name: 'brand', type: 'relationship', relationTo: 'brands', required: true },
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
      access: { create: permissionOwner, update: permissionChange },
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
