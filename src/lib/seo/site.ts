// A-2.5 (PRD PUB-12): the site-wide facts every search-engine builder shares.

/** The name written at the end of the hub's and a brand's title, and used for the hub. */
export const SITE_NAME = 'Zeus Independent'

/** What every builder is told: the public address to build links on, and (optionally) the indexing switch. */
export type HeadOptions = {
  /** The public address, from readPublicBase(): an origin and an optional path prefix, no trailing slash. */
  base: string
  /**
   * Whether search engines may index the pages. Left out, the builders read the one switch, isIndexingOn() in
   * src/lib/security-headers.ts (the same switch B-2.4's header reads). Tests and previews may state it themselves.
   */
  indexing?: boolean
}

const LOCAL_BASE = 'http://localhost:3000'
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

/**
 * The public address of the site (ZI_PUBLIC_URL), the base of every canonical address, JSON-LD address and sitemap
 * entry: an origin and, if the pages live under one, a path prefix, such as https://example.com/apps/zi.
 *
 * Unset means this computer only. A copy running anywhere else must set it, because a canonical address that points
 * at localhost would tell a search engine the wrong home for every page. The check mirrors ZI_SERVER_URL's: exactly an
 * address, with no spaces or quotes around it, no query, hash, login part or trailing slash, and https unless it is
 * this computer. The error never repeats what was typed.
 */
export function readPublicBase(source: Record<string, string | undefined> = process.env): string {
  const value = source.ZI_PUBLIC_URL
  if (value === undefined || value === '') return LOCAL_BASE

  let accepted: string | undefined
  try {
    const url = new URL(value)
    const isLocal = LOCAL_HOSTS.includes(url.hostname)
    const isSecure = url.protocol === 'https:' || (url.protocol === 'http:' && isLocal)
    const prefix = url.pathname === '/' ? '' : url.pathname
    const plainPath = !prefix.includes('//') && !prefix.endsWith('/')
    // Equal to what was typed: this alone refuses a query, a hash, a login part, spaces and a trailing slash, because
    // the parsed address is rebuilt without any of them.
    const exact = url.origin + prefix === value
    if (isSecure && plainPath && exact) accepted = value
  } catch {
    // Not an address at all.
  }
  if (!accepted) {
    throw new Error(
      'Cannot start: ZI_PUBLIC_URL must be only the public address of the site, such as https://example.com or ' +
        'https://example.com/apps/zi (https, no query, no trailing slash). Leave it empty to use this computer only.',
    )
  }
  return accepted
}
