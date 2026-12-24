/**
 * Who may do what (implementation plan section 9.3, ADM-7). One table, so a change is one reviewed line.
 * Anything not listed here is refused, including a missing or misspelled role.
 */
export type Role = 'owner' | 'editor' | 'sales' | 'system'

export type Action =
  | 'catalogue:read'
  | 'catalogue:write'
  | 'brand-flags:write'
  | 'users:manage'
  | 'lead:lookup'
  | 'admin:login'
  | 'rates:write'
  | 'sources:write'

export const ROLES: readonly Role[] = ['owner', 'editor', 'sales', 'system']

const ALLOWED: Record<Role, readonly Action[]> = {
  // Everything, including the owner-only brand flags and managing people.
  owner: [
    'catalogue:read', 'catalogue:write', 'brand-flags:write', 'users:manage', 'lead:lookup', 'admin:login',
    'rates:write', 'sources:write',
  ],
  // Create, edit and archive watches, notes, photos and imports. No owner-only flags, no people, no leads.
  // B-1.5: also the source list (names, links, robots notes, daily limits); never the exchange rates.
  editor: ['catalogue:read', 'catalogue:write', 'admin:login', 'sources:write'],
  // Read the catalogue and look up a ZI- code. Edits nothing.
  sales: ['catalogue:read', 'lead:lookup', 'admin:login'],
  // The importer: reads and writes watch rows. Never signs in as a person, never changes flags.
  // B-1.5: also the daily exchange rates (A-2.8 writes them); never the source list it obeys.
  system: ['catalogue:read', 'catalogue:write', 'rates:write'],
}

export function can(role: Role | null | undefined, action: Action): boolean {
  if (typeof role !== 'string' || !Object.hasOwn(ALLOWED, role)) return false
  return ALLOWED[role].includes(action)
}
