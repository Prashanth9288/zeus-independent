import { type Action, can, type Role } from './roles'

export type ScreenAccess = 'allowed' | 'signed-out' | 'forbidden'

/**
 * B-2.12: who may see a custom admin screen. Payload does not send a signed-out visitor to the login page on a
 * custom screen, so every screen calls this with the signed-in user from its server props
 * (`initPageResult.req.user`, the full user, not the read-filtered `user` prop) and the action the screen needs.
 * A screen is for a person who signs in to the admin, so the user needs 'admin:login' as well as the action: the
 * importer (system) never sees one. tests/unit/admin-screens.test.ts checks that each screen calls it.
 */
export function requireScreen(user: { role?: Role | null } | null | undefined, action: Action): ScreenAccess {
  if (!user) return 'signed-out'
  return can(user.role, 'admin:login') && can(user.role, action) ? 'allowed' : 'forbidden'
}
