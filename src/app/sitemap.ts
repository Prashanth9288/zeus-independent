// A-2.5 (PRD PUB-12): /sitemap.xml. It reads only getSitemapEntries() (contract C7) and the one indexing switch.
// The list is empty while indexing is off (see src/lib/seo/crawl.ts).
import type { MetadataRoute } from 'next'

import { buildSitemap, readPublicBase } from '@/lib/seo'
import { getSitemapEntries } from '@/server/queries'

// The list changes whenever a brand or watch does, so it is built when asked and never frozen at build time.
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap(await getSitemapEntries(), { base: readPublicBase() })
}
