import type { Payload } from 'payload'

import { watchName } from '@/domain/whatsapp/links'
import { watchPath } from '@/lib/seo/paths'

import type { AlertContact, AlertStore, AlertWatch, Mailer, NoteRange } from './types'

// B-6.6: the real store, on the alert-contacts, watches, brands and market-notes tables. The routes and jobs are the
// only writers of alert-contacts, so they pass overrideAccess (the table refuses every write through the API).

type Db = Pick<Payload, 'find' | 'create' | 'update' | 'delete'>
const SYSTEM = { overrideAccess: true, depth: 0 } as const

const idOf = (value: unknown): number | null => {
  if (typeof value === 'number') return value
  if (typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'number') return (value as { id: number }).id
  return null
}
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null)

type ContactDoc = {
  id: number
  email: string
  watch: unknown
  tokenNonce: string
  tokenHash: string
  createdAt: string
  confirmedAt?: string | null
  lastLowUsd?: number | null
  lastHighUsd?: number | null
}
const toContact = (doc: ContactDoc): AlertContact => ({
  id: doc.id,
  email: doc.email,
  watchId: idOf(doc.watch) ?? -1,
  tokenNonce: doc.tokenNonce,
  tokenHash: doc.tokenHash,
  createdAt: doc.createdAt,
  confirmedAt: doc.confirmedAt ?? null,
  lastLowUsd: numberOrNull(doc.lastLowUsd),
  lastHighUsd: numberOrNull(doc.lastHighUsd),
})

type WatchDoc = { id: number; handle: string; title: string; reference?: string | null; status?: string | null; brand: unknown }

async function toWatches(db: Db, docs: WatchDoc[]): Promise<Map<number, AlertWatch>> {
  const brandIds = [...new Set(docs.map((w) => idOf(w.brand)).filter((id): id is number => id !== null))]
  const brands =
    brandIds.length === 0
      ? []
      : (await db.find({ collection: 'brands', where: { id: { in: brandIds } }, pagination: false, select: { handle: true, name: true, status: true }, ...SYSTEM })).docs
  const brandOf = new Map(brands.map((b) => [b.id, b]))
  const out = new Map<number, AlertWatch>()
  for (const w of docs) {
    const brand = brandOf.get(idOf(w.brand) ?? -1)
    if (!brand) continue
    out.set(w.id, {
      id: w.id,
      handle: w.handle,
      name: watchName({ handle: w.handle, brandName: brand.name, reference: w.reference ?? null, title: w.title }),
      path: watchPath(brand.handle, w.handle),
      // As the watch page: a live watch of a live brand (src/server/queries/).
      live: w.status === 'active' && brand.status === 'active',
    })
  }
  return out
}

const WATCH_FIELDS = { handle: true, title: true, reference: true, status: true, brand: true } as const
const CONTACT_FIELDS = { email: true, watch: true, tokenNonce: true, tokenHash: true, createdAt: true, confirmedAt: true, lastLowUsd: true, lastHighUsd: true } as const

export function payloadAlertStore(db: Db): AlertStore {
  const contacts = async (where: Record<string, unknown>, limit: number, sort = 'createdAt') =>
    (
      await db.find({ collection: 'alert-contacts', where: where as never, sort, limit, pagination: false, select: CONTACT_FIELDS, ...SYSTEM })
    ).docs.map((doc) => toContact(doc as unknown as ContactDoc))
  const existing = async (email: string, watchId: number) =>
    (await contacts({ and: [{ email: { equals: email } }, { watch: { equals: watchId } }] }, 1))[0] ?? null

  return {
    async liveWatch(handle) {
      const found = await db.find({
        collection: 'watches',
        where: { and: [{ handle: { equals: handle } }, { status: { equals: 'active' } }] },
        limit: 1,
        select: WATCH_FIELDS,
        ...SYSTEM,
      })
      const doc = found.docs[0] as unknown as WatchDoc | undefined
      const watch = doc ? (await toWatches(db, [doc])).get(doc.id) : undefined
      return watch?.live ? watch : null
    },

    async addContact(contact) {
      if (await existing(contact.email, contact.watchId)) return null
      try {
        const made = await db.create({
          collection: 'alert-contacts',
          data: {
            email: contact.email,
            emailKey: contact.emailKey,
            watch: contact.watchId,
            tokenNonce: contact.tokenNonce,
            tokenHash: contact.tokenHash,
            consentAt: contact.consentAt,
            consentWording: contact.consentWording,
          },
          ...SYSTEM,
        })
        return made.id as number
      } catch (error) {
        // Two posts at once: the table's one-row-per-email-and-watch rule refused the second.
        if (await existing(contact.email, contact.watchId)) return null
        throw error
      }
    },

    async recentRequests(emailKey, since) {
      const found = await db.find({
        collection: 'alert-contacts',
        where: { and: [{ emailKey: { equals: emailKey } }, { createdAt: { greater_than_equal: since } }] },
        limit: 1,
        select: {},
        ...SYSTEM,
      })
      return found.totalDocs
    },

    async rekey(id, tokenHash) {
      await db.update({ collection: 'alert-contacts', id, data: { tokenHash }, ...SYSTEM })
    },

    async contactByTokenHash(hash) {
      return (await contacts({ tokenHash: { equals: hash } }, 1))[0] ?? null
    },

    async confirm(id, at, range) {
      await db.update({ collection: 'alert-contacts', id, data: { confirmedAt: at, lastLowUsd: range?.lowUsd ?? null, lastHighUsd: range?.highUsd ?? null }, ...SYSTEM })
    },

    async remove(id) {
      await db.delete({ collection: 'alert-contacts', id, ...SYSTEM })
    },

    async newestRanges(watchIds) {
      const out = new Map<number, NoteRange>()
      if (watchIds.length === 0) return out
      const notes = await db.find({
        collection: 'market-notes',
        where: { watch: { in: watchIds } },
        sort: ['-date', '-createdAt'],
        pagination: false,
        select: { watch: true, lowUsd: true, highUsd: true },
        ...SYSTEM,
      })
      for (const note of notes.docs) {
        const watchId = idOf(note.watch)
        if (watchId === null || out.has(watchId)) continue
        out.set(watchId, { lowUsd: numberOrNull(note.lowUsd), highUsd: numberOrNull(note.highUsd) })
      }
      return out
    },

    async watches(watchIds) {
      if (watchIds.length === 0) return new Map()
      const found = await db.find({ collection: 'watches', where: { id: { in: watchIds } }, pagination: false, select: WATCH_FIELDS, ...SYSTEM })
      return toWatches(db, found.docs as unknown as WatchDoc[])
    },

    async confirmedContacts(limit) {
      return contacts({ confirmedAt: { exists: true } }, limit, 'id')
    },

    async markAlerted(id, range, at) {
      await db.update({ collection: 'alert-contacts', id, data: { lastLowUsd: range.lowUsd, lastHighUsd: range.highUsd, lastAlertAt: at }, ...SYSTEM })
    },

    async oldContacts({ createdBefore, unconfirmedBefore, limit }) {
      return contacts(
        {
          or: [
            { createdAt: { less_than: createdBefore } },
            { and: [{ confirmedAt: { exists: false } }, { createdAt: { less_than: unconfirmedBefore } }] },
          ],
        },
        limit,
      )
    },
  }
}

/**
 * The email service of B-2.4 (Payload's adapter: Resend when RESEND_API_KEY is set, a console stand-in that sends
 * nothing otherwise). The Resend adapter never throws and answers an empty id when Resend refused or could not be
 * reached; both count as not sent, and so does the stand-in.
 */
export function payloadMailer(payload: Pick<Payload, 'sendEmail'>): Mailer {
  return async (message) => {
    try {
      // Headers go on only when the message has some (the alert email's one-click unsubscribe pair, finding 71).
      const result = (await payload.sendEmail({
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.headers ? { headers: message.headers } : {}),
      })) as unknown
      // Only an id from the service counts: the console stand-in (no RESEND_API_KEY) answers nothing and sends nothing.
      const id = typeof result === 'object' && result !== null ? (result as { id?: unknown }).id : undefined
      return typeof id === 'string' && id !== ''
    } catch {
      return false
    }
  }
}
