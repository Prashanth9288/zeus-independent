import type { CollectionConfig } from 'payload'

import { AuditEvents } from './AuditEvents'
import { Brands } from './Brands'
import { Facts } from './Facts'
import { FxRates } from './FxRates'
import { ImportRuns } from './ImportRuns'
import { Leads } from './Leads'
import { LinkChecks } from './LinkChecks'
import { LookupLog } from './LookupLog'
import { AlertContacts } from './AlertContacts'
import { MarketNotes } from './MarketNotes'
import { PricePoints } from './PricePoints'
import { Redirects } from './Redirects'
import { Sources } from './Sources'
import { Users } from './Users'
import { ValueHistory } from './ValueHistory'
import { WatchCollections } from './WatchCollections'
import { Watches } from './Watches'

// Person B's collections. Person A's list is registry-a.ts; index.ts joins the two. Each person edits only their own.
// Users comes first: the admin signs in with it.
export const collectionsB: CollectionConfig[] = [
  Users,
  Brands,
  WatchCollections,
  Watches,
  Redirects,
  // B-1.5: evidence and pipeline tables.
  MarketNotes,
  ValueHistory,
  Facts,
  PricePoints,
  Sources,
  ImportRuns,
  Leads,
  FxRates,
  // B-1.7: the audit log (only the audit plugin writes it).
  AuditEvents,
  // B-5.4: what the daily link check found (only the link-check job writes it).
  LinkChecks,
  // B-5.2: every market lookup (only the market job writes it).
  LookupLog,
  // B-6.6: save a watch and get alerts (only the save-and-alert code writes it).
  AlertContacts,
]
