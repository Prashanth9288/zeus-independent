import type { CollectionConfig } from 'payload'

import { leadReaders, nobody, ownerOnly } from './evidence-access'

// B-6.6 (PUB-15): a visitor's email for one watch, to be told when the watch's market note changes. Written only by the
// save-and-alert code (src/server/alerts/), which skips the access rules: through the API nobody creates or edits a
// row; the owner and sales read them; only the owner deletes one by hand (a removal request). A row is only a request
// until its owner clicks the confirmation link (confirmedAt); unsubscribing deletes it at once, and the retention job
// (src/server/alerts/retention.ts) deletes it after the AP-25 period, or after a week if it was never confirmed.
// custom.personal keeps the address out of the audit log; the link values are never readable through the API.
const hidden = { read: () => false, create: () => false, update: () => false }

export const AlertContacts: CollectionConfig = {
  slug: 'alert-contacts',
  admin: { useAsTitle: 'email', defaultColumns: ['email', 'watch', 'confirmedAt', 'createdAt'] },
  access: { read: leadReaders, create: nobody, update: nobody, delete: ownerOnly },
  // One row per email and watch: a repeat request stores nothing new.
  indexes: [{ fields: ['email', 'watch'], unique: true }],
  fields: [
    { name: 'email', type: 'text', required: true, index: true, custom: { personal: true } },
    // The address as counted for the per-address limit (without its +tag; for Gmail without its dots).
    { name: 'emailKey', type: 'text', required: true, index: true, access: hidden, admin: { hidden: true }, custom: { personal: true } },
    { name: 'watch', type: 'relationship', relationTo: 'watches', required: true, index: true },
    // The link token is made from tokenNonce with the server's secret; tokenHash finds the row from a link.
    { name: 'tokenNonce', type: 'text', required: true, access: hidden, admin: { hidden: true }, custom: { personal: true } },
    { name: 'tokenHash', type: 'text', required: true, unique: true, index: true, access: hidden, admin: { hidden: true }, custom: { personal: true } },
    // The consent record: the server's time and the wording version the visitor saw.
    { name: 'consentAt', type: 'date', required: true, admin: { readOnly: true } },
    { name: 'consentWording', type: 'text', required: true, admin: { readOnly: true } },
    { name: 'confirmedAt', type: 'date', admin: { readOnly: true } },
    // The range the contact was last told about (or confirmed against), and when it last got an alert.
    { name: 'lastLowUsd', type: 'number', admin: { readOnly: true } },
    { name: 'lastHighUsd', type: 'number', admin: { readOnly: true } },
    { name: 'lastAlertAt', type: 'date', admin: { readOnly: true } },
  ],
}
