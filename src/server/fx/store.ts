// A-2.8: the fx-rates table (Person B's, B-1.5), read and written through Payload so its field rules and the audit log
// apply. This is server code with nobody signed in, so it passes by the table's staff-only access on purpose.
import type { StoredRate } from './rates'
import type { FetchedRate } from './source'

export type FxStore = {
  read(): Promise<StoredRate[]>
  save(rate: FetchedRate, sourceName: string): Promise<void>
}

// Loaded on first use, so that importing getRates() neither reads the settings nor opens the database.
const database = async () => {
  const { getPayload } = await import('payload')
  const { default: config } = await import('@payload-config')
  return getPayload({ config })
}

/**
 * About three months of daily rows (29 currencies on each day the bank publishes), so that a rate nobody renewed, such as
 * one the owner typed in, is still there to be shown as stale. The site keeps the answer for an hour (load-rates.ts).
 */
const NEWEST_ROWS = 2_000

export const payloadStore: FxStore = {
  async read() {
    const payload = await database()
    const { docs } = await payload.find({
      collection: 'fx-rates',
      sort: '-date',
      limit: NEWEST_ROWS,
      depth: 0,
      overrideAccess: true,
    })
    return docs.map((doc) => ({
      currency: doc.currency,
      date: doc.date.slice(0, 10),
      perUsd: doc.perUsd,
      confirmedAt: new Date(doc.updatedAt),
    }))
  },

  // One row for each currency and day. Saving the same day again moves updatedAt, which is how a rate is confirmed.
  async save({ currency, date, perUsd }, sourceName) {
    const payload = await database()
    const nextDay = new Date(Date.parse(`${date}T00:00:00.000Z`) + 24 * 3_600_000).toISOString()
    const { docs } = await payload.find({
      collection: 'fx-rates',
      where: {
        and: [
          { currency: { equals: currency } },
          { date: { greater_than_equal: `${date}T00:00:00.000Z` } },
          { date: { less_than: nextDay } },
        ],
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    // Noon UTC is the same calendar day in every time zone the admin is likely to be read in.
    const data = { currency, date: `${date}T12:00:00.000Z`, perUsd, source: sourceName }
    if (docs[0]) await payload.update({ collection: 'fx-rates', id: docs[0].id, data, overrideAccess: true })
    else await payload.create({ collection: 'fx-rates', data, overrideAccess: true })
  },
}
