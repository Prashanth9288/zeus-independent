// A-2.5 (PRD PUB-12): /robots.txt. While indexing is off it refuses every crawler; once the owner approves public
// launch (AP-31) and promotes a new build it allows them and names the sitemap (see src/lib/seo/crawl.ts).
import type { MetadataRoute } from 'next'

import { buildRobots, readPublicBase } from '@/lib/seo'

export default function robots(): MetadataRoute.Robots {
  return buildRobots({ base: readPublicBase() })
}
