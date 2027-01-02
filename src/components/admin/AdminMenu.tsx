import type { ServerProps } from 'payload'

import { requireScreen } from '@/access/require-screen'
import type { Action, Role } from '@/access/roles'
import { adminScreens } from '@/admin-screens'

import { AdminMenuLinks, type MenuLink } from './AdminMenuLinks'

// B-1.3 follow-up: the custom admin screens in the sidebar, under Payload's own links. Registered as afterNavLinks by
// src/plugins/admin-menu.ts. The menu only hides what a role may not open; each screen still checks for itself.

/** The screens in the menu, in this order, with the right each one asks for (a test compares it with the screen). */
export const MENU: readonly { screen: string; action: Action }[] = [
  { screen: 'leadLookup', action: 'lead:lookup' },
  { screen: 'marketQueue', action: 'catalogue:read' },
  { screen: 'staleData', action: 'catalogue:read' },
  { screen: 'photoRights', action: 'catalogue:read' },
  { screen: 'twoFactor', action: 'admin:login' },
]

const GROUP = 'Tools'

export function menuFor(user: { role?: Role | null } | null | undefined): MenuLink[] {
  return MENU.filter(({ action }) => requireScreen(user, action) === 'allowed').map(({ screen }) => {
    const { meta, path } = adminScreens[screen]
    return { href: `/admin${path}`, label: String(meta?.title ?? screen) }
  })
}

export async function AdminMenu({ payload, user }: ServerProps) {
  const links = menuFor(user)
  if (!user || links.length === 0) return null
  // Payload keeps which groups a person closed in their own preferences, and reads them for its own groups only.
  const { docs } = await payload.find({
    collection: 'payload-preferences',
    depth: 0,
    limit: 1,
    pagination: false,
    where: {
      and: [{ key: { equals: 'nav' } }, { 'user.relationTo': { equals: user.collection } }, { 'user.value': { equals: user.id } }],
    },
  })
  const saved = docs[0]?.value as { groups?: Record<string, { open?: boolean }> } | undefined
  return <AdminMenuLinks label={GROUP} isOpen={saved?.groups?.[GROUP]?.open} links={links} />
}
