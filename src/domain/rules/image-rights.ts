import { isWebLink } from './web-link'

export type PhotoPermission = 'public_credited' | 'cleared' | 'not_cleared' | 'removed_on_request'

/** R9: a photo is shown only with permission, a credit line and a source link. */
export function isPhotoVisible(p: {
  permission: PhotoPermission
  credit: string | null
  sourceUrl: string | null
}): boolean {
  const permitted = p.permission === 'public_credited' || p.permission === 'cleared'
  return permitted && VISIBLE.test(p.credit ?? '') && isWebLink(p.sourceUrl)
}

// A credit needs at least one letter, digit, punctuation mark or symbol. Spaces and zero-width characters show nothing.
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u
