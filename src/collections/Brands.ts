import type { CollectionConfig } from 'payload'

import { cascadeBrandChanges, enforceBrandRules } from '../hooks/enforce-brand-rules'
import { applyRedirects, handleLock } from '../hooks/handle-lock'
import { catalogueRead, catalogueWrite, importerFills, importerRecorded, never, ownerFlag } from './catalogue-access'

export const STATUS_OPTIONS = ['draft', 'active', 'archived'] as const
export const SHOPIFY_VISIBILITY_OPTIONS = ['live', 'hidden', 'unknown'] as const
export const SHOPIFY_SOURCE_OPTIONS = ['metaobject', 'theme_file'] as const

// B-1.3 (plan v2 Task 8, ADM-1): field names exactly as in team/contracts/data-model.md. B-1.6: the save-time rules
// (src/hooks/enforce-brand-rules.ts, handle-lock.ts). The audit log arrives in B-1.7. Document locking stays on.
export const Brands: CollectionConfig = {
  slug: 'brands',
  // A duplicate is made from the stored record, which would copy the owner's evidence groups into a record anyone
  // with write access creates (independent check, 15 Dec 2026). New records start from the import or a blank form.
  disableDuplicate: true,
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'handle', 'status', 'updatedAt'],
  },
  access: { read: catalogueRead, create: catalogueWrite, update: catalogueWrite, delete: never },
  hooks: { beforeChange: [enforceBrandRules, handleLock('brand')], afterChange: [applyRedirects('brand'), cascadeBrandChanges] },
  fields: [
    // Person A's Activate brand button (A-1.3 stub, A-1.13 real), wired by its path only (contract C8). A ui field
    // stores nothing; as the form's first field it pushes the fields down at every width. Issue #32: in the
    // 44 px document-controls row it covered "Last Modified" and the Handle label on a phone.
    { name: 'activateBrand', type: 'ui', admin: { components: { Field: '/components/admin/ActivateBrandButton#ActivateBrandButton' } } },
    { name: 'handle', type: 'text', required: true, unique: true, index: true },
    // The record's Shopify handle. The import sets it once and finds records by it, so a rename never duplicates.
    { name: 'sourceHandle', type: 'text', unique: true, index: true, access: importerFills('sourceHandle'), admin: { readOnly: true } },
    { name: 'name', type: 'text', required: true },
    { name: 'country', type: 'text' },
    { name: 'origin', type: 'text' },
    { name: 'founded', type: 'text' },
    { name: 'founders', type: 'text' },
    { name: 'ownership', type: 'text' },
    { name: 'tier', type: 'text', access: importerRecorded },
    { name: 'story', type: 'textarea' },
    { name: 'whyCollectible', type: 'textarea' },
    { name: 'productionNote', type: 'textarea' },
    { name: 'website', type: 'text' },
    { name: 'instagramHandle', type: 'text' },
    { name: 'inStoreCollectionId', type: 'text' },
    { name: 'status', type: 'select', options: [...STATUS_OPTIONS], defaultValue: 'draft', required: true, index: true },
    // Set by the save itself (handle-lock.ts): true once the brand has been active. Nobody sets or clears it.
    { name: 'everActive', type: 'checkbox', defaultValue: false, admin: { readOnly: true } },
    { name: 'shopifyVisibility', type: 'select', options: [...SHOPIFY_VISIBILITY_OPTIONS], access: importerFills('shopifyVisibility'), admin: { readOnly: true } },
    { name: 'shopifySource', type: 'select', options: [...SHOPIFY_SOURCE_OPTIONS], access: importerFills('shopifySource'), admin: { readOnly: true } },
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
