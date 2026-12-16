// A-2.6: the shop's own folder on cdn.shopify.com (ZI_SHOP_FILES_PREFIX), read from the settings.
// Kept apart from the save hook so the photo command can read it without loading Payload.
import { isValidShopPrefix } from '../../domain/rules/image-link'

/**
 * The folder of this shop's files, such as /s/files/1/0001/2345/6789/, or nothing when it is not set (then a photo link
 * may be any file on cdn.shopify.com, as before A-2.6). A value that is set but is not a shop folder stops with a
 * message that names the setting and never repeats the value.
 */
export function readShopFilesPrefix(source: Record<string, string | undefined> = process.env): string | undefined {
  const value = source.ZI_SHOP_FILES_PREFIX
  if (value === undefined || value === '') return undefined
  if (!isValidShopPrefix(value)) {
    throw new Error(
      'Cannot check photo links: ZI_SHOP_FILES_PREFIX must be the shop folder on cdn.shopify.com, such as ' +
        '/s/files/1/0001/2345/6789/ (a slash at both ends). Leave it empty to accept a file from any shop.',
    )
  }
  return value
}
