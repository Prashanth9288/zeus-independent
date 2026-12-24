import type { Payload } from 'payload'

import type { MarketStore, StoredWatch } from './results'
import { dayOf, type LookupRow } from './schedule'
import { retailCheckedOn } from './results'

// B-5.2: the market job's tables. The job runs server-side for the system account, so it writes with overrideAccess:
// the lookup log refuses every write through the API (only this job writes it). Each lookup's writes (the note, the
// watch's refresh days, the log row) run in one transaction: all or nothing.

type StorePayload = Pick<Payload, 'find' | 'create' | 'update' | 'db'>
const all = { pagination: false, depth: 0, overrideAccess: true } as const

const idOf = (value: unknown): number | null => {
  if (typeof value === 'number') return value
  if (typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'number') return (value as { id: number }).id
  return null
}

export function payloadMarketStore(payload: StorePayload): MarketStore {
  return {
    async activeWatches() {
      const [watches, brands] = await Promise.all([
        payload.find({
          collection: 'watches',
          ...all,
          where: { status: { equals: 'active' } },
          select: {
            handle: true, brand: true, status: true, reference: true, modelKey: true, nextMarketRefresh: true,
            nextRetailRefresh: true, noDataUntil: true, retailPriceUsd: true, retailSourceUrl: true, retailPriceAsOfText: true,
          },
        }),
        payload.find({ collection: 'brands', ...all, select: { handle: true } }),
      ])
      const handles = new Map(brands.docs.map((b) => [b.id, b.handle]))
      const out: StoredWatch[] = []
      for (const w of watches.docs) {
        const brandId = idOf(w.brand)
        const brandHandle = brandId === null ? undefined : handles.get(brandId)
        if (!brandHandle) continue
        out.push({
          id: w.id,
          handle: w.handle,
          brandHandle,
          status: w.status,
          reference: w.reference ?? null,
          modelKey: w.modelKey ?? null,
          nextMarketRefresh: w.nextMarketRefresh ?? null,
          nextRetailRefresh: w.nextRetailRefresh ?? null,
          noDataUntil: w.noDataUntil ?? null,
          retailUsd: typeof w.retailPriceUsd === 'number' ? w.retailPriceUsd : null,
          retailSourceUrl: w.retailSourceUrl ?? null,
          retailCheckedOn: retailCheckedOn(w.retailPriceAsOfText),
        })
      }
      return out
    },

    async clickCounts(sinceIso) {
      const leads = await payload.find({
        collection: 'leads',
        ...all,
        where: { and: [{ type: { equals: 'enquiry' } }, { createdAt: { greater_than_equal: sinceIso } }, { watch: { exists: true } }] },
        select: { watch: true },
      })
      const counts = new Map<number, number>()
      for (const lead of leads.docs) {
        const id = idOf(lead.watch)
        if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      return counts
    },

    async pastLookups(sinceDay) {
      // The rejected links (dropped) are left out: the queue never needs them, and they are the bulk of a row.
      const rows = await payload.find({
        collection: 'lookup-log',
        ...all,
        where: { date: { greater_than_equal: `${sinceDay}T00:00:00.000Z` } },
        select: {
          date: true, watch: true, brandHandle: true, reference: true, modelKey: true, scope: true, outcome: true,
          listingsFound: true, listingsMatched: true, listingsUsed: true, nextLookupOn: true, noteWritten: true, reason: true,
        },
      })
      const out: LookupRow[] = []
      for (const r of rows.docs) {
        const watchId = idOf(r.watch)
        const date = dayOf(r.date)
        if (watchId === null || date === null) continue
        out.push({
          date,
          watchId,
          brandHandle: r.brandHandle,
          reference: r.reference ?? null,
          modelKey: r.modelKey ?? null,
          scope: r.scope,
          outcome: r.outcome,
          listingsFound: r.listingsFound ?? 0,
          listingsMatched: r.listingsMatched ?? 0,
          listingsUsed: r.listingsUsed ?? 0,
          dropped: [],
          nextLookupOn: dayOf(r.nextLookupOn),
          noteWritten: r.noteWritten === true,
          reason: r.reason ?? null,
        })
      }
      return out
    },

    async saveLookup({ watchId, note, dates, row }) {
      const transactionID = await payload.db.beginTransaction()
      if (transactionID === null) throw new Error('the database gave no transaction for the market lookup')
      const req = { transactionID }
      try {
        if (note) {
          await payload.create({
            collection: 'market-notes',
            overrideAccess: true,
            req,
            data: {
              watch: watchId,
              lowUsd: note.lowUsd,
              highUsd: note.highUsd,
              date: note.date,
              basis: note.basis,
              sources: note.sources,
              dataPoints: note.dataPoints,
              position: note.position ?? null,
              scope: note.scope,
            },
          })
        }
        if (dates) await payload.update({ collection: 'watches', id: watchId, overrideAccess: true, req, data: dates })
        await payload.create({
          collection: 'lookup-log',
          overrideAccess: true,
          req,
          data: {
            date: row.date,
            watch: row.watchId,
            brandHandle: row.brandHandle,
            reference: row.reference,
            modelKey: row.modelKey,
            scope: row.scope,
            outcome: row.outcome,
            listingsFound: row.listingsFound,
            listingsMatched: row.listingsMatched,
            listingsUsed: row.listingsUsed,
            noteWritten: row.noteWritten,
            dropped: row.dropped,
            nextLookupOn: row.nextLookupOn,
            reason: row.reason,
          },
        })
        await payload.db.commitTransaction(transactionID)
      } catch (error) {
        await payload.db.rollbackTransaction(transactionID)
        throw error
      }
    },
  }
}
