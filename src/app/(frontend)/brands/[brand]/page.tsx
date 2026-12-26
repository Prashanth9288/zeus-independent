import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import React from 'react'

import { BrandGallery, BrandViewTracker, readBrandQuery } from '@/features/brand-gallery'
import { brandHead, brandJsonLd, brandPath, readPublicBase, serializeJsonLd } from '@/lib/seo'
import { getBrandPage, redirectFor } from '@/server/queries'

// A-2.3 and A-2.4 (PRD PUB-2, PUB-3): the brand page. A thin wrapper (section 4.6): the search, filters and page number
// in the address go to getBrandPage, and src/features/brand-gallery draws the result. An address that finds nothing may
// be the old handle of a renamed brand: it then goes on to the new one, and otherwise it is not found.
type Props = {
  params: Promise<{ brand: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ brand }, search] = await Promise.all([params, searchParams])
  const page = await getBrandPage(brand, readBrandQuery(search))
  return page ? brandHead(page, { base: readPublicBase() }) : {}
}

export default async function BrandRoute({ params, searchParams }: Props) {
  const [{ brand }, search] = await Promise.all([params, searchParams])
  const query = readBrandQuery(search)
  const page = await getBrandPage(brand, query)
  if (!page) {
    const moved = await redirectFor('brand', brand)
    if (moved) permanentRedirect(brandPath(moved.to))
    notFound()
  }
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(brandJsonLd(page, { base: readPublicBase() })) }}
      />
      <BrandViewTracker brand={page.brand.handle} />
      <BrandGallery page={page} query={query} />
    </>
  )
}
