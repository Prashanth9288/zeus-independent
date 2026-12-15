import { can, type Role } from '../../access/roles'

// A-1.7 (PRD ADM-3, rule R9): takeDownPhoto sets a photo's permission to removed_on_request and keeps the record.
// Nobody deletes a photo row (the table has no delete), so the take-down is the only way a photo leaves the site, and
// the record stays as proof of what was taken down and when.

/** A photo as the take-down reads it. Only the permission matters here. */
export type PhotoDoc = { id: number | string; permission?: string | null; [field: string]: unknown }

/** The person asking. The same shape as the signed-in user Payload hands to a route or a hook. */
export type Caller = { id: number | string; email?: string | null; role?: Role | null }

/**
 * The part of Payload's local API this service uses. It has no delete on purpose. 'images' is not in the generated
 * collection list until Person B's tables arrive (B-1.3), so the route casts the real Payload object to this type once.
 */
export interface PhotosPayload {
  findByID(args: {
    collection: 'images'
    id: number | string
    depth: 0
    disableErrors: true
    user: Caller
    overrideAccess: false
  }): Promise<PhotoDoc | null>
  update(args: {
    collection: 'images'
    id: number | string
    data: { permission: 'removed_on_request' }
    depth: 0
    user: Caller
    overrideAccess: false
  }): Promise<unknown>
}

export type TakeDownResult =
  | { ok: true; status: 'removed' | 'already_removed' }
  | { ok: false; reason: 'forbidden' | 'not_found' }

/** Who may take a photo down: the owner and the editor, not the sales or the system user (guide 8.2). */
export function canTakeDownPhotos(role: Role | null | undefined): boolean {
  return can(role, 'catalogue:write') && can(role, 'admin:login')
}

/**
 * Takes one photo down. It acts as the signed-in person with access rules on, so the save-time rules and the audit log
 * see who did it. A photo that is already removed is reported and not written again, so a repeat adds no second event.
 */
export async function takeDownPhoto(
  payload: PhotosPayload,
  photoId: number | string,
  user: Caller | null,
): Promise<TakeDownResult> {
  // The route has checked already; this is the second lock, for any other caller of the service.
  if (!user || !canTakeDownPhotos(user.role)) return { ok: false, reason: 'forbidden' }

  const photo = await payload.findByID({
    collection: 'images',
    id: photoId,
    depth: 0,
    disableErrors: true,
    user,
    overrideAccess: false,
  })
  if (!photo) return { ok: false, reason: 'not_found' }
  if (photo.permission === 'removed_on_request') return { ok: true, status: 'already_removed' }

  await payload.update({
    collection: 'images',
    id: photoId,
    data: { permission: 'removed_on_request' },
    depth: 0,
    user,
    overrideAccess: false,
  })
  return { ok: true, status: 'removed' }
}
