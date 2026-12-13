/** An old address that sends visitors to the new one (contract C11). Brands and watches keep separate lists. */
export type Redirect = { kind: 'brand' | 'watch'; from: string; to: string }

/**
 * D11: the redirect rows to write and remove when a record's handle changes from change.from to change.to.
 * Every old handle points straight at the newest one (one hop), nothing loops, the new handle never keeps
 * a redirect of its own, and redirects of the other kind are never touched.
 */
export function redirectChanges(existing: Redirect[], change: Redirect): { upsert: Redirect[]; remove: Redirect[] } {
  if (change.from === change.to) return { upsert: [], remove: [] }
  const upsert: Redirect[] = []
  const remove: Redirect[] = []
  for (const r of existing) {
    if (r.kind !== change.kind) continue
    // The new handle is in use again, so an old redirect from it would send its own page away.
    if (r.from === change.to) remove.push({ ...r })
    // An older handle of this record now points at the newest handle, not at the one being left.
    else if (r.to === change.from) upsert.push({ ...r, to: change.to })
  }
  upsert.push({ ...change })
  return { upsert, remove }
}
