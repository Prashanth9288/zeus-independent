import type { CollectionBeforeChangeHook } from 'payload'

import { can } from '../../access/roles'

// Issue 142, point C (rule R9). The owner clears one picture of one watch. When anyone else puts another picture on that
// row, or moves it to another watch, nobody has cleared what it shows now, so it goes back to not_cleared and the owner
// looks at it again. The table's field rule (Images.ts) stops others from setting the permission; this stops them from
// changing what the permission was given for. A photo that was taken down stays down.

const ON_A_PAGE = ['cleared', 'public_credited']

/** A relationship is an id, or the whole record when it was read with depth. */
const idOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'id' in value ? (value as { id: unknown }).id : value

export const clearAgain: CollectionBeforeChangeHook = ({ data, originalDoc, operation, req }) => {
  if (operation !== 'update' || can(req.user?.role, 'brand-flags:write')) return data
  if (!ON_A_PAGE.includes(data.permission ?? originalDoc?.permission)) return data
  const changed = (field: 'url' | 'watch') => data[field] !== undefined && idOf(data[field]) !== idOf(originalDoc?.[field])
  return changed('url') || changed('watch') ? { ...data, permission: 'not_cleared' } : data
}
