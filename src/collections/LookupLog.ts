import type { CollectionConfig } from 'payload'

import type { LookupOutcome } from '../domain/market-note'
import { nobody, signedInStaff } from './evidence-access'

// B-5.2 (PRD PIPE-4, 8.3 rule 7): one row for every market lookup, including "no data", and one for a run the
// collector stopped at a human check ('blocked'). The daily queue reads it back: what was looked up today, which
// brands are exhausted, whether today's run was blocked. Only the market job writes it (server-side); nobody
// creates, edits or deletes a row through the API or the admin, so the history cannot be changed by hand.
const OUTCOMES = [
  'range',
  'retail_only',
  'no_data',
  'mixed_variants',
  'single_listing_no_retail',
  'retail_without_source',
  'retail_without_date',
  'no_reference',
  'blocked',
] as const satisfies ReadonlyArray<LookupOutcome | 'blocked'>
// Every outcome the rules engine can give has its choice here: a new one fails the type check until it is added.
const everyOutcome: Exclude<LookupOutcome, (typeof OUTCOMES)[number]> extends never ? true : never = true
void everyOutcome

export const LookupLog: CollectionConfig = {
  slug: 'lookup-log',
  admin: {
    useAsTitle: 'brandHandle',
    defaultColumns: ['date', 'watch', 'brandHandle', 'outcome', 'listingsFound', 'noteWritten'],
    description: 'Written by the daily market job. Read-only.',
  },
  access: { read: signedInStaff, create: nobody, update: nobody, delete: nobody },
  disableDuplicate: true,
  defaultSort: '-date',
  fields: [
    { name: 'date', type: 'date', required: true, index: true, admin: { readOnly: true } },
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true, index: true, admin: { readOnly: true } },
    { name: 'brandHandle', type: 'text', required: true, index: true, admin: { readOnly: true } },
    { name: 'reference', type: 'text', admin: { readOnly: true } },
    { name: 'modelKey', type: 'text', admin: { readOnly: true } },
    { name: 'scope', type: 'select', options: ['reference', 'model'], required: true, admin: { readOnly: true } },
    { name: 'outcome', type: 'select', options: [...OUTCOMES], required: true, index: true, admin: { readOnly: true } },
    { name: 'listingsFound', type: 'number', min: 0, admin: { readOnly: true } },
    { name: 'listingsMatched', type: 'number', min: 0, admin: { readOnly: true } },
    { name: 'listingsUsed', type: 'number', min: 0, admin: { readOnly: true } },
    { name: 'noteWritten', type: 'checkbox', defaultValue: false, admin: { readOnly: true } },
    { name: 'dropped', type: 'json', admin: { readOnly: true } },
    { name: 'nextLookupOn', type: 'date', admin: { readOnly: true } },
    { name: 'reason', type: 'text', admin: { readOnly: true } },
  ],
}
