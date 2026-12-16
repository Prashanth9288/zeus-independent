import type { Where } from 'payload'

import { isValidHandle } from '../../domain/rules/handle'
import type { RedirectRow } from '../queries/types'

// B-2.3 (contract C11): where an old brand or watch handle moved. The handle lock (B-1.6) writes one redirects row
// per old address when the owner renames a record; the not-found page calls redirectFor(kind, from)
// (src/server/queries), which asks this. One hop only: a row always points at the record's current handle.

/** The part of Payload's local API this needs (payload itself fits). */
export type RedirectStore = {
  find(args: {
    collection: 'redirects'
    where: Where
    limit?: number
    depth?: number
    overrideAccess?: boolean
    pagination?: boolean
  }): Promise<{ docs: { kind?: unknown; from?: unknown; to?: unknown }[] }>
}

// The longest address part looked up; a longer one is not a handle the catalogue ever had.
const HANDLE_MAX = 200

export async function findRedirect(store: RedirectStore, kind: 'brand' | 'watch', from: string): Promise<RedirectRow | null> {
  const handle = from.trim().toLowerCase()
  // Only a valid handle (src/domain/rules/handle.ts) is asked about; anything else cannot have moved.
  if (handle.length > HANDLE_MAX || !isValidHandle(handle)) return null
  const { docs } = await store.find({
    collection: 'redirects',
    where: { and: [{ kind: { equals: kind } }, { from: { equals: handle } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    pagination: false,
  })
  const row = docs[0]
  if (!row || typeof row.to !== 'string' || row.to === handle) return null
  return { kind, from: handle, to: row.to }
}
