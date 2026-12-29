import type { Metadata } from 'next'

import { brandMetadata, brandScreen } from '../../brand-route'
import type { SearchParams } from '../../hub-route'

// A-2.3 and A-2.4 (PRD PUB-2, PUB-3): the brand page. A thin wrapper (section 4.6): the search, filters and page number
// in the address go to getBrandPage, and src/features/brand-gallery draws the result.
type Props = { params: Promise<{ brand: string }>; searchParams: SearchParams }

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  return brandMetadata((await params).brand, searchParams)
}

export default async function BrandRoute({ params, searchParams }: Props) {
  return brandScreen((await params).brand, searchParams)
}
