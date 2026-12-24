import type { CollectionConfig } from 'payload'

import { nobody, rateWriters, signedInStaff } from './evidence-access'

// B-1.5: the day's exchange rates (A-2.8 fills them; pages read them only through getRates(), contract C15).
// Written by the owner and the importer only; kept, never deleted.
export const FxRates: CollectionConfig = {
  slug: 'fx-rates',
  access: { read: signedInStaff, create: rateWriters, update: rateWriters, delete: nobody },
  fields: [
    { name: 'currency', type: 'text', required: true, index: true },
    { name: 'date', type: 'date', required: true, index: true },
    { name: 'perUsd', type: 'number', required: true, min: 0 },
    { name: 'source', type: 'text' },
  ],
}
