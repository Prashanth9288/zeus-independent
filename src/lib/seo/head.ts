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
import { brandDescription, brandTitle, hubDescription, hubTitle, watchDescription, watchTitle } from './copy'
import { allLanguages, DEFAULT_LANGUAGE } from './languages'
import { brandPath, comparePath, hubPath, watchPath } from './paths'
import type { HeadOptions } from './site'
import { headStrings } from './strings'

/** The same value B-2.4's X-Robots-Tag header sends while indexing is off. */
export const NOINDEX = 'noindex, nofollow'

export type PageHead = {
  title: string
  description: string
  /** `languages` (hreflang, A-6.8) only when there is more than one language. */
  alternates: { canonical: string; languages?: Record<string, string> }
  /** Present (as NOINDEX) only while indexing is off. */
  robots?: string
}

/** Whether the page may be indexed: what the caller said, or else the one switch. */
export const indexingOn = (options: HeadOptions): boolean => options.indexing ?? isIndexingOn()

/** The hreflang pairs of one page, or undefined while English is the only language. English is the default. */
export function languagesOf(address: (language: string) => string): Record<string, string> | undefined {
  const languages = allLanguages()
  if (languages.length < 2) return undefined
  const pairs = Object.fromEntries(languages.map(({ code }) => [code, address(code)]))
  return { ...pairs, 'x-default': address(DEFAULT_LANGUAGE) }
}

function head(
  options: HeadOptions,
  title: string,
  description: string,
  canonical: string,
  languages?: Record<string, string>,
): PageHead {
  const result: PageHead = { title, description, alternates: languages ? { canonical, languages } : { canonical } }
  if (!indexingOn(options)) result.robots = NOINDEX
  return result
}

/** An address on the public base. The hub's path is "/", so its address ends in a slash. */
export const addressOf = (options: HeadOptions, path: string): string => `${options.base}${path}`

/** A brand's canonical address: its plain page, and for page 2 onward that page's own address. Filters and search never appear. */
export function brandAddress(options: HeadOptions, page: BrandPage, language: string = DEFAULT_LANGUAGE): string {
  const plain = addressOf(options, brandPath(page.brand.handle, language))
  return page.page > 1 ? `${plain}?page=${page.page}` : plain
}

export const watchAddress = (options: HeadOptions, page: WatchPage): string =>
  addressOf(options, watchPath(page.brand.handle, page.watch.handle))

export function hubHead(options: HeadOptions, language: string = DEFAULT_LANGUAGE): PageHead {
  const address = (code: string) => addressOf(options, hubPath(code))
  return head(options, hubTitle(language), hubDescription(language), address(language), languagesOf(address))
}

export function brandHead(page: BrandPage, options: HeadOptions, language: string = DEFAULT_LANGUAGE): PageHead {
  const address = (code: string) => brandAddress(options, page, code)
  return head(options, brandTitle(page, language), brandDescription(page, language), address(language), languagesOf(address))
}

export function watchHead(page: WatchPage, options: HeadOptions): PageHead {
  return head(options, watchTitle(page), watchDescription(page), watchAddress(options, page))
}

/** The compare page (B-6.9). Its canonical address leaves out ?w=, so every choice of watches is the one page. */
export function compareHead(options: HeadOptions): PageHead {
  const words = headStrings(DEFAULT_LANGUAGE)
  return head(options, words.compareTitle, words.compareDescription, addressOf(options, comparePath()))
}
