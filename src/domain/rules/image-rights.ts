import { isWebLink } from './web-link'

export type PhotoPermission = 'public_credited' | 'cleared' | 'not_cleared' | 'removed_on_request'

/** R9: a photo is shown only with permission, a credit line and a source link. */
export function isPhotoVisible(p: {
  permission: PhotoPermission
  credit: string | null
  sourceUrl: string | null
}): boolean {
  const permitted = p.permission === 'public_credited' || p.permission === 'cleared'
  return permitted && Boolean(p.credit?.trim()) && isWebLink(p.sourceUrl)
}
