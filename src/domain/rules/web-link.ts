/** A full web address that someone can open and check. D6: no link, no value. */
export function isWebLink(value: string | null | undefined): boolean {
  if (!value || !/^https?:\/\//i.test(value)) return false
  try {
    return new URL(value).hostname.includes('.')
  } catch {
    return false
  }
}
