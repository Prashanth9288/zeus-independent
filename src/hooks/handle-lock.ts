import { APIError, type CollectionAfterChangeHook, type CollectionBeforeChangeHook, type PayloadRequest } from 'payload'

import { can } from '../access/roles'
import { isPolicyHandle } from '../domain/rules/brand-policy'
import { isHandleLocked, isValidHandle, planHandleChange } from '../domain/rules/handle'
import { type Redirect, redirectChanges } from '../domain/rules/redirects'

type Kind = Redirect['kind']

export const isOwner = (req: PayloadRequest): boolean => can(req.user?.role, 'brand-flags:write')

/**
 * B-1.6 (D11, plan v2 Task 8 step 5): the "has been live" mark and the handle lock for brands and watches.
 * The save sets everActive itself, whatever the request sends. A handle that has been public changes only by the
 * owner, and the old address then redirects (redirectChanges decides the rows). A brand a policy rule is keyed on
 * never changes handle. A handle another record's redirect still points from is refused; a record may take back
 * one of its own old handles. The checks run before the save; the redirect rows are written after the record itself
 * is written (applyRedirects), in the same transaction, so a save that fails validation leaves no row behind.
 */
export function handleLock(kind: Kind): CollectionBeforeChangeHook {
  return async ({ data, originalDoc, operation, req }) => {
    const stored = operation === 'update' ? originalDoc : undefined
    const status = data.status ?? stored?.status
    data.everActive = stored?.everActive === true || status === 'active'

    const from: string | undefined = stored?.handle
    const to: unknown = data.handle ?? from
    if (from !== undefined && to === from) return data
    if (!isValidHandle(to)) throw new APIError('handle may use only lower-case letters, digits, "-" and "_"', 400)

    const existing = await rowsOf(kind, req)
    if (existing.some((r) => r.from === to && r.to !== from)) {
      throw new APIError(`handle "${to}" still redirects to another ${kind}; choose a different handle`, 400)
    }
    if (from === undefined) return data

    if (kind === 'brand' && isPolicyHandle(from)) {
      throw new APIError('handle cannot change: a brand rule is keyed on this handle', 400)
    }
    const plan = planHandleChange({ from, to, everActive: isHandleLocked(stored ?? {}), isOwner: isOwner(req) })
    if (!plan.allowed) throw new APIError('handle cannot change once it has been public', 400)
    return data
  }
}

const rowsOf = async (kind: Kind, req: PayloadRequest) =>
  (
    await req.payload.find({ collection: 'redirects', where: { kind: { equals: kind } }, pagination: false, depth: 0, overrideAccess: true, req })
  ).docs.map((r) => ({ id: r.id, kind: r.kind, from: r.from, to: r.to }))

/** B-1.6 (D11): writes the redirect rows for a handle change once the record is saved (redirectChanges decides them). */
export function applyRedirects(kind: Kind): CollectionAfterChangeHook {
  return async ({ doc, previousDoc, operation, req }) => {
    const from: string | undefined = operation === 'update' ? previousDoc?.handle : undefined
    const to: string = doc.handle
    if (from === undefined || from === to) return doc
    const plan = planHandleChange({ from, to, everActive: isHandleLocked(previousDoc ?? {}), isOwner: isOwner(req) })
    const existing = await rowsOf(kind, req)
    const { upsert, remove } = redirectChanges(existing, { kind, from, to })
    // With no redirect planned (never public), the old handle gets no row of its own; older rows still follow.
    const rows = plan.redirect ? upsert : upsert.filter((r) => !(r.from === from && r.to === to))
    for (const r of remove) {
      const row = existing.find((e) => e.from === r.from && e.to === r.to)
      if (row) await req.payload.delete({ collection: 'redirects', id: row.id, overrideAccess: true, req })
    }
    for (const r of rows) {
      const row = existing.find((e) => e.from === r.from)
      if (row) await req.payload.update({ collection: 'redirects', id: row.id, data: { to: r.to }, overrideAccess: true, req })
      else await req.payload.create({ collection: 'redirects', data: { kind, from: r.from, to: r.to }, overrideAccess: true, req })
    }
    return doc
  }
}
