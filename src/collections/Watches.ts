import type { CollectionConfig } from 'payload'

import { SHOPIFY_SOURCE_OPTIONS, SHOPIFY_VISIBILITY_OPTIONS, STATUS_OPTIONS } from './Brands'
import { confirmWatchBrandLive, enforceWatchRules } from '../hooks/enforce-watch-rules'
import { applyRedirects, handleLock } from '../hooks/handle-lock'
import { catalogueRead, catalogueWrite, importerFills, importerRecorded, never, ownerFlag } from './catalogue-access'

// B-1.3 (plan v2 Task 8, ADM-1): field names exactly as in team/contracts/data-model.md. There is no field for a
// selling price: prices stay blank until the owner approves them. Document locking stays on.
export const Watches: CollectionConfig = {
  slug: 'watches',
  // A duplicate is made from the stored record, which would copy the owner's evidence groups into a record anyone
  // with write access creates (independent check, 15 Dec 2026). New records start from the import or a blank form.
  disableDuplicate: true,
  admin: { useAsTitle: 'title', defaultColumns: ['title', 'brand', 'reference', 'status', 'updatedAt'] },
  access: { read: catalogueRead, create: catalogueWrite, update: catalogueWrite, delete: never },
  // B-1.6: the save-time rules (src/hooks/enforce-watch-rules.ts, handle-lock.ts).
  hooks: { beforeChange: [enforceWatchRules, handleLock('watch')], afterChange: [applyRedirects('watch'), confirmWatchBrandLive] },
  fields: [
    { name: 'handle', type: 'text', required: true, unique: true, index: true },
    { name: 'sourceHandle', type: 'text', unique: true, index: true, access: importerFills('sourceHandle'), admin: { readOnly: true } },
    { name: 'brand', type: 'relationship', relationTo: 'brands', required: true, index: true },
    { name: 'watchCollection', type: 'relationship', relationTo: 'watch-collections', index: true },
    { name: 'title', type: 'text', required: true },
    { name: 'subtitle', type: 'text' },
    { name: 'reference', type: 'text', index: true },
    { name: 'modelKey', type: 'text', index: true },
    {
      name: 'editionType',
      type: 'select',
      options: ['regular', 'limited', 'unique', 'discontinued', 'unknown'],
      defaultValue: 'unknown',
    },
    {
      name: 'productionStatus',
      type: 'select',
      options: ['in_production', 'discontinued', 'unique_or_commission', 'not_confirmed'],
      defaultValue: 'not_confirmed',
    },
    { name: 'audience', type: 'select', options: ['men', 'ladies', 'unisex', 'unspecified'], defaultValue: 'unspecified' },
    { name: 'lastChecked', type: 'date' },
    // Specifications.
    { name: 'caseMaterial', type: 'text' },
    { name: 'caseDiameterMm', type: 'number', min: 0 },
    { name: 'caseDiameterText', type: 'text' },
    { name: 'caseText', type: 'text' },
    { name: 'thicknessMm', type: 'number', min: 0 },
    { name: 'dialColour', type: 'text' },
    { name: 'strap', type: 'text' },
    { name: 'movement', type: 'text' },
    { name: 'calibre', type: 'text' },
    { name: 'powerReserveH', type: 'number', min: 0 },
    { name: 'waterResistanceM', type: 'number', min: 0 },
    { name: 'complications', type: 'textarea' },
    { name: 'limitedTo', type: 'number', min: 0 },
    { name: 'yearIntroduced', type: 'number' },
    { name: 'yearDiscontinued', type: 'number' },
    { name: 'yearText', type: 'text' },
    { name: 'description', type: 'textarea' },
    // Retail price as published by the brand, and where the record came from. Evidence, never a selling price.
    { name: 'retailPriceUsd', type: 'number', min: 0 },
    { name: 'retailPriceOriginal', type: 'number', min: 0 },
    { name: 'retailCurrency', type: 'text' },
    { name: 'retailPriceAsOfText', type: 'text' },
    { name: 'retailSourceUrl', type: 'text' },
    { name: 'sourceUrl', type: 'text' },
    { name: 'importedAt', type: 'date' },
    { name: 'importRunId', type: 'text', index: true },
    { name: 'importHash', type: 'text' },
    // State.
    { name: 'status', type: 'select', options: [...STATUS_OPTIONS], defaultValue: 'draft', required: true, index: true },
    { name: 'everActive', type: 'checkbox', defaultValue: false, admin: { readOnly: true } },
    { name: 'shopifyVisibility', type: 'select', options: [...SHOPIFY_VISIBILITY_OPTIONS], access: importerFills('shopifyVisibility'), admin: { readOnly: true } },
    { name: 'shopifySource', type: 'select', options: [...SHOPIFY_SOURCE_OPTIONS], access: importerFills('shopifySource'), admin: { readOnly: true } },
    // Why this watch must stay a draft.
    { name: 'holdReasons', type: 'text', hasMany: true, access: importerRecorded },
    { name: 'nextMarketRefresh', type: 'date' },
    { name: 'nextRetailRefresh', type: 'date' },
    { name: 'noDataUntil', type: 'date' },
    // D7: the owner's evidence for an "under retail" percentage on this watch. The import never writes it; it is
    // never shown as a price.
    {
      name: 'percentClaim',
      type: 'group',
      access: ownerFlag,
      fields: [
        { name: 'percent', type: 'number', min: 0, max: 100 },
        { name: 'reference', type: 'text' },
        { name: 'mrp', type: 'number', min: 0 },
        { name: 'comparedPrice', type: 'number', min: 0 },
        { name: 'currency', type: 'text' },
        { name: 'mrpUrl', type: 'text' },
        { name: 'comparedUrl', type: 'text' },
        { name: 'checkedOn', type: 'date' },
        { name: 'verified', type: 'checkbox', defaultValue: false },
      ],
    },
  ],
}
