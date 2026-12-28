import type { Metadata } from 'next'

import { Compare, parseComparePicks } from '@/features/compare'
import { compareHead, readPublicBase } from '@/lib/seo'
import { getCompareWatches } from '@/server/queries'

// B-6.9 (PRD PUB-14): compare up to three watches. A thin wrapper (section 4.6): the address ?w=brand/handle,...
// is read by parseComparePicks, getCompareWatches returns at most three active watches, and Compare draws the table.
export function generateMetadata(): Metadata {
  // Endless combinations of the same watches: never indexed, and never in the sitemap.
  return { ...compareHead({ base: readPublicBase() }), robots: { index: false, follow: true } }
}

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { w } = await searchParams
  const watches = await getCompareWatches(parseComparePicks(w))
  return <Compare watches={watches} />
}
