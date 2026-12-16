import type { CollectionConfig } from 'payload'

import { catalogueRead, catalogueWrite, never, ownerFlag } from './catalogue-access'

export const STATUS_OPTIONS = ['draft', 'active', 'archived'] as const
export const SHOPIFY_VISIBILITY_OPTIONS = ['live', 'hidden', 'unknown'] as const
export const SHOPIFY_SOURCE_OPTIONS = ['metaobject', 'theme_file'] as const

// B-1.3 (plan v2 Task 8, ADM-1): field names exactly as in team/contracts/data-model.md. The save-time rules
// (handle lock, badge evidence, redirects) arrive in B-1.6; the audit log in B-1.7. Document locking stays on.
export const Brands: CollectionConfig = {
  slug: 'brands',
  // A duplicate is made from the stored record, which would copy the owner's evidence groups into a record anyone
  // with write access creates (independent check, 15 Dec 2026). New records start from the import or a blank form.
  disableDuplicate: true,
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'handle', 'status', 'updatedAt'],
    components: {
      edit: {
        // Person A's button (A-1.3 stub, A-1.13 real), wired by its path only (contract C8).
        beforeDocumentControls: ['/components/admin/ActivateBrandButton#ActivateBrandButton'],
      },
    },
  },
  access: { read: catalogueRead, create: catalogueWrite, update: catalogueWrite, delete: never },
  fields: [
    { name: 'handle', type: 'text', required: true, unique: true, index: true },
    // The record's Shopify handle. The import sets it once and finds records by it, so a rename never duplicates.
    { name: 'sourceHandle', type: 'text', unique: true, index: true },
    { name: 'name', type: 'text', required: true },
    { name: 'country', type: 'text' },
    { name: 'origin', type: 'text' },
    { name: 'founded', type: 'text' },
    { name: 'founders', type: 'text' },
    { name: 'ownership', type: 'text' },
    { name: 'tier', type: 'text', access: ownerFlag },
    { name: 'story', type: 'textarea' },
    { name: 'whyCollectible', type: 'textarea' },
    { name: 'productionNote', type: 'textarea' },
    { name: 'website', type: 'text' },
    { name: 'instagramHandle', type: 'text' },
    { name: 'inStoreCollectionId', type: 'text' },
    { name: 'status', type: 'select', options: [...STATUS_OPTIONS], defaultValue: 'draft', required: true, index: true },
    { name: 'everActive', type: 'checkbox', defaultValue: false },
    { name: 'shopifyVisibility', type: 'select', options: [...SHOPIFY_VISIBILITY_OPTIONS] },
    { name: 'shopifySource', type: 'select', options: [...SHOPIFY_SOURCE_OPTIONS] },
    { name: 'adsExcluded', type: 'checkbox', defaultValue: true, access: ownerFlag },
    { name: 'underRetail', type: 'checkbox', defaultValue: false, access: ownerFlag },
    {
      name: 'underRetailEvidence',
      type: 'group',
      access: ownerFlag,
      fields: [
        { name: 'retailerName', type: 'text' },
        { name: 'url', type: 'text' },
        { name: 'checkedOn', type: 'date' },
        { name: 'verified', type: 'checkbox', defaultValue: false },
      ],
    },
    { name: 'excluded', type: 'checkbox', defaultValue: false, access: ownerFlag },
    { name: 'dataSourceNote', type: 'textarea' },
    { name: 'seoTitle', type: 'text' },
    { name: 'seoDescription', type: 'textarea' },
  ],
}
