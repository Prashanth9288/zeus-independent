import { APIError, type CollectionBeforeChangeHook } from 'payload'

import { imageLinkProblem } from '../domain/rules/image-link'
import { readShopFilesPrefix } from '../server/photos/shop-prefix'

export { readShopFilesPrefix }

// A-1.7 (PRD ADM-3): a new or changed photo link is saved only if Shopify answers a HEAD request for it with 200 and an
// image content type. The rules for what a good answer is live in src/domain/rules/image-link.ts (A-1.5).
//
//  - Only cdn.shopify.com is ever fetched. The address is judged first, and a wrong address is refused before any
//    request is made, so this hook cannot be used to make the server fetch some other site.
//  - Redirects are not followed: a redirect is an answer other than 200, so it is refused (and a redirect cannot lead
//    the request to another host).
//  - An unchanged link is not asked again. A photo whose link has since died must still be taken down (A-1.7
//    takeDownPhoto only changes the permission), so the check runs only when the link is new or different.

/** What Shopify answered, or nothing for status and contentType if there was no answer. */
export type HeadAnswer = { status: number | null; contentType: string | null }
export type HeadFn = (url: string) => Promise<HeadAnswer>

/** A slow answer is the same as no answer: an admin save must not hang on Shopify. */
export const HEAD_TIMEOUT_MS = 8_000

/** The one request: HEAD, no redirects, no cookies, no extra headers. A failed request is "no answer", not an error. */
export const headRequest: HeadFn = async (url) => {
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    })
    return { status: response.status, contentType: response.headers.get('content-type') }
  } catch {
    return { status: null, contentType: null }
  }
}

// With a perfect answer, any complaint can only be about the address itself.
const addressProblem = (url: unknown, shopPrefix: string | undefined) => imageLinkProblem(url, 200, 'image/jpeg', shopPrefix)

/**
 * The save hook. `head` is a parameter so the tests never touch the network; the table uses the real request.
 * `getPrefix` gives this shop's own folder on cdn.shopify.com (ZI_SHOP_FILES_PREFIX, A-2.6). When it is set, a link to
 * another shop's file is refused before any request is made; when it is not, any file on cdn.shopify.com is accepted
 * as before. It is read on each save of a new or changed link, so an unchanged link (a take-down) never depends on it.
 */
export function makeCheckImageLink(
  head: HeadFn,
  getPrefix: () => string | undefined = readShopFilesPrefix,
): CollectionBeforeChangeHook {
  return async ({ data, originalDoc, operation }) => {
    const url: unknown = data?.url
    if (url === undefined) return data
    if (operation === 'update' && url === originalDoc?.url) return data

    const prefix = getPrefix()
    const wrongAddress = addressProblem(url, prefix)
    if (wrongAddress) throw new APIError(wrongAddress, 400)

    const answer = await head(url as string)
    // The address was judged above (with the shop folder); this judges Shopify's answer.
    const problem = imageLinkProblem(url, answer.status, answer.contentType)
    if (problem) throw new APIError(problem, 400)
    return data
  }
}

/** The hook the photos table registers. */
export const checkImageLink: CollectionBeforeChangeHook = makeCheckImageLink(headRequest)
