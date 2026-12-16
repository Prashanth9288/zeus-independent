// A-2.5 (PRD PUB-12): the head of every public page: a unique title, description and canonical address, and the
// robots tag while indexing is off. A page's generateMetadata() returns what these return; PageHead is a subset of
// Next's Metadata, so it can be returned as it is.
//
// The robots tag matters because the pages are served through Shopify's App Proxy, where robots.txt does not reach
// them: the X-Robots-Tag header (B-2.4, securityHeaders()) and this meta tag are what keep them out of search results
// until the owner approves public launch (AP-31). Both read the one switch, isIndexingOn(). Once it is on, no page is
// ever marked noindex, so the key is left out altogether rather than set to something harmless.
import type { BrandPage, WatchPage } from '@/server/queries'

import { isIndexingOn } from '../security-headers'
import { HUB_DESCRIPTION, HUB_TITLE, brandDescription, brandTitle, watchDescription, watchTitle } from './copy'
import { brandPath, hubPath, watchPath } from './paths'
import type { HeadOptions } from './site'

/** The same value B-2.4's X-Robots-Tag header sends while indexing is off. */
export const NOINDEX = 'noindex, nofollow'

export type PageHead = {
  title: string
  description: string
  alternates: { canonical: string }
  /** Present (as NOINDEX) only while indexing is off. */
  robots?: string
}

/** Whether the page may be indexed: what the caller said, or else the one switch. */
export const indexingOn = (options: HeadOptions): boolean => options.indexing ?? isIndexingOn()

function head(options: HeadOptions, title: string, description: string, canonical: string): PageHead {
  const result: PageHead = { title, description, alternates: { canonical } }
  if (!indexingOn(options)) result.robots = NOINDEX
  return result
}

/** An address on the public base. The hub's path is "/", so its address ends in a slash. */
export const addressOf = (options: HeadOptions, path: string): string => `${options.base}${path}`

/** A brand's canonical address: its plain page, and for page 2 onward that page's own address. Filters and search never appear. */
export function brandAddress(options: HeadOptions, page: BrandPage): string {
  const plain = addressOf(options, brandPath(page.brand.handle))
  return page.page > 1 ? `${plain}?page=${page.page}` : plain
}

export const watchAddress = (options: HeadOptions, page: WatchPage): string =>
  addressOf(options, watchPath(page.brand.handle, page.watch.handle))

export function hubHead(options: HeadOptions): PageHead {
  return head(options, HUB_TITLE, HUB_DESCRIPTION, addressOf(options, hubPath()))
}

export function brandHead(page: BrandPage, options: HeadOptions): PageHead {
  return head(options, brandTitle(page), brandDescription(page), brandAddress(options, page))
}

export function watchHead(page: WatchPage, options: HeadOptions): PageHead {
  return head(options, watchTitle(page), watchDescription(page), watchAddress(options, page))
}
