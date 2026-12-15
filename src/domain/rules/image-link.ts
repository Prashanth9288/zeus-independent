// A-1.5: the photo-link rule (PRD ADM-3). A photo link is usable only if it is an https address on cdn.shopify.com,
// Shopify answered it with status 200, and the answer's content type is an image.
//
// This file only judges text: it fetches nothing. A-1.7's save hook makes the one HEAD request (to cdn.shopify.com
// only) and passes the answer's status and content type here.
//
// The address is checked by hand, not with a URL parser, because parsers disagree about backslashes, login parts,
// ports and hidden characters, and a photo link is fetched by our own server. The Python twin in
// importers/zi_importers/common/links.py (A-1.6) takes the same steps, and tests/vectors/image-link.json holds the
// examples both read (contract C6), so the two cannot drift apart. Change the steps in both places and add the
// example to the vectors file in the same pull request.
//
// Two traps this file avoids on purpose:
//  - Case folding. Every case-insensitive comparison is ASCII only (asciiLower), and no regular expression combines
//    the i and u flags: the long s and the Kelvin sign fold to the ASCII letters s and k, so a host spelled with a
//    long s would otherwise pass for cdn.shopify.com. This file holds no non-ASCII character and no unicode escape.
//  - Hidden characters. A link is refused if it holds anything but the visible ASCII characters (! to ~) or if it
//    holds a backslash. Shopify percent-encodes every other character in a file name, so a real link never has one,
//    and a space, a line break or a zero-width character (which some parsers drop silently) never gets through.

const REQUIRED_SCHEME = 'https://'
const REQUIRED_HOST = 'cdn.shopify.com'

// One image type: "image/" and then a token (the characters RFC 9110 allows in a media subtype, minus the quote and
// bracket characters). It is tested after the type is lower-cased, so no case flag is needed. In Python use
// fullmatch: Python's $ also matches before a final line break, JavaScript's does not.
const IMAGE_MEDIA_TYPE = /^image\/[a-z0-9][a-z0-9!#$&^_.+-]*$/

// A-2.6: one shop's own folder on cdn.shopify.com, such as /s/files/1/0001/2345/6789/ (a slash at both ends, and at least
// three groups of digits after "files", so it names one shop and not a whole family of them).
const SHOP_PREFIX = /^\/s\/files\/[0-9]+(\/[0-9]+){2,4}\/$/

/** True when the value is the folder of one shop on cdn.shopify.com (the setting ZI_SHOP_FILES_PREFIX). */
export function isValidShopPrefix(value: unknown): value is string {
  return typeof value === 'string' && SHOP_PREFIX.test(value)
}

/** Lower-cases the ASCII letters A to Z and leaves every other character alone. */
const asciiLower = (value: string): string =>
  value.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32))

/** True when every character is a visible ASCII character (! to ~, no space) and none is a backslash. */
function isPlainLink(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x21 || code > 0x7e || code === 0x5c) return false
  }
  return true
}

/**
 * What is wrong with where a link points inside cdn.shopify.com, given this shop's folder. `location` is everything
 * after the host. Only the path counts (the query and the hash are cut off, so the folder cannot hide in them), it
 * must start with the shop's folder and name a file in it, and it must not climb out of it with a dot segment or hide
 * a dot or a slash in a percent code (a CDN may read those as the real thing).
 */
function shopFolderProblem(location: string, shopPrefix: string): string | undefined {
  if (!isValidShopPrefix(shopPrefix)) {
    return 'The setting for this shop\'s photo folder is not valid, so no photo link can be accepted.'
  }
  const path = location.split(/[?#]/, 1)[0]
  if (!path.startsWith(shopPrefix) || path.length === shopPrefix.length) {
    return 'The photo link must be a file in this shop\'s own Shopify Files.'
  }
  if (/%2[ef]|%5c/i.test(path) || path.split('/').some((part) => part === '.' || part === '..')) {
    return 'The photo link has a path that is not plain, so it cannot be checked against this shop\'s folder.'
  }
  return undefined
}

/**
 * What is wrong with a photo link, or nothing if it is usable.
 * Checked in this order: the address, then Shopify's answer (status exactly 200), then the content type.
 * `status` is the HTTP status of the answer, or null if there was none; `contentType` is its Content-Type header.
 * The messages never repeat the link: they can end up in an admin screen or a log.
 */
export function imageLinkProblem(
  url: unknown,
  status: unknown,
  contentType: unknown,
  shopPrefix?: string,
): string | undefined {
  if (typeof url !== 'string' || url === '') return 'The photo link is missing.'
  if (!isPlainLink(url)) {
    return 'The photo link has a space, a backslash or a character outside plain ASCII in it.'
  }
  if (!asciiLower(url).startsWith(REQUIRED_SCHEME)) return 'The photo link must start with https://.'

  // The host part is whatever sits between https:// and the first slash, question mark or hash. It must be exactly
  // cdn.shopify.com: this refuses a login part (before an @), a port, a trailing dot, another site and a look-alike.
  const rest = url.slice(REQUIRED_SCHEME.length)
  const hostEnd = rest.search(/[/?#]/)
  const host = hostEnd === -1 ? rest : rest.slice(0, hostEnd)
  if (asciiLower(host) !== REQUIRED_HOST) {
    return 'The photo link must be an address on cdn.shopify.com (Shopify Files).'
  }

  // A-2.6: when this shop's folder is known, the file must be inside it. Without it (undefined) any shop's file on
  // cdn.shopify.com is accepted, as before. This step needs a runtime setting, so it has no shared example in
  // tests/vectors/image-link.json; the Python twin takes it when it meets this change.
  if (shopPrefix !== undefined) {
    const shopProblem = shopFolderProblem(hostEnd === -1 ? '' : rest.slice(hostEnd), shopPrefix)
    if (shopProblem) return shopProblem
  }

  if (status !== 200) return 'Shopify did not answer the photo link with 200 (OK), so the photo cannot be used.'

  if (typeof contentType !== 'string') return 'Shopify did not say what kind of file the photo link is; it must be an image.'
  // The type is what comes before a semicolon; HTTP allows spaces and tabs around it.
  const mediaType = asciiLower(contentType.split(';', 1)[0].replace(/^[ \t]+|[ \t]+$/g, ''))
  if (!IMAGE_MEDIA_TYPE.test(mediaType)) return 'The photo link is not an image: its content type must be image/something.'

  return undefined
}
