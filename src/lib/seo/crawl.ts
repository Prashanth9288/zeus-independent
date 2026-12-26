// A-2.5 (PRD PUB-12): what crawlers are told: the sitemap and robots.txt. Both follow the one indexing switch.
//
// While indexing is off (until the owner approves public launch, AP-31):
//  - robots.txt refuses every crawler and names no sitemap. It governs only the app's own address; for pages served
//    through Shopify's App Proxy the X-Robots-Tag header and the robots meta tag are what protect them (head.ts).
//  - the sitemap is EMPTY. It would otherwise hand out the address of every page (58 brands and 4,769 watches) while
//    the pages are meant to stay unlinked, and a sitemap of noindex pages is a mistake Search Console reports.
// Once indexing is on, the sitemap lists the hub and every active brand and watch, and robots.txt names it.
//
// The sitemap only ever holds what getSitemapEntries() returns, which is active records only (contract C7). One
// sitemap file holds 50,000 addresses; the scale test of Phase 5 (50,000 watches) will need Next's generateSitemaps(),
// which A-3.7 (indexing and sitemaps) adds with the live switch.
import type { MetadataRoute } from 'next'

import { isValidHandle } from '@/domain/rules/handle'
import type { SitemapEntries } from '@/server/queries'

import { addressOf, indexingOn, languagesOf } from './head'
import { allLanguages } from './languages'
import { brandPath, hubPath, watchPath } from './paths'
import type { HeadOptions } from './site'

type Entry = { url: string; lastModified?: string; alternates?: { languages: Record<string, string> } }

const validDate = (value: string): string | undefined => (Number.isNaN(Date.parse(value)) ? undefined : value)

export function buildSitemap(entries: SitemapEntries, options: HeadOptions): MetadataRoute.Sitemap {
  if (!indexingOn(options)) return []

  // A hub or brand page is listed once for each language, each naming all of them (A-6.8).
  const inEveryLanguage = (path: (language: string) => string, lastModified: string | undefined): Entry[] => {
    const languages = languagesOf((code) => addressOf(options, path(code)))
    return allLanguages().map(({ code }) => ({
      url: addressOf(options, path(code)),
      lastModified,
      ...(languages ? { alternates: { languages } } : {}),
    }))
  }

  const brands: Entry[] = entries.brands
    .filter((brand) => isValidHandle(brand.handle))
    .flatMap((brand) => inEveryLanguage((code) => brandPath(brand.handle, code), validDate(brand.updatedAt)))
  const watches: Entry[] = entries.watches
    .filter((watch) => isValidHandle(watch.brandHandle) && isValidHandle(watch.handle))
    .map((watch) => ({
      url: addressOf(options, watchPath(watch.brandHandle, watch.handle)),
      lastModified: validDate(watch.updatedAt),
    }))

  // The hub changes whenever anything under it does, so it carries the newest date of them all.
  const dates = [...brands, ...watches].flatMap((entry) => (entry.lastModified ? [entry.lastModified] : []))
  const newest = dates.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
  const hubs = inEveryLanguage((code) => hubPath(code), newest)

  return [...hubs, ...brands, ...watches].map(({ lastModified, ...entry }) => (lastModified ? { ...entry, lastModified } : entry))
}

export function buildRobots(options: HeadOptions): MetadataRoute.Robots {
  if (!indexingOn(options)) return { rules: { userAgent: '*', disallow: '/' } }
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${options.base}/sitemap.xml` }
}
