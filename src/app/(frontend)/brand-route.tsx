// A-2.3, A-2.4 (PRD PUB-2, PUB-3) and A-6.8: the brand page, in any language. Not a route of its own: the two page.tsx
// files call it. An address that finds nothing may be the old handle of a renamed brand: it then goes on to the new
// one, and otherwise it is not found.
import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import React from 'react'

import { BrandGallery, BrandViewTracker, readBrandQuery } from '@/features/brand-gallery'
import { brandHead, brandJsonLd, brandPath, readPublicBase, serializeJsonLd } from '@/lib/seo'
import { getBrandPage, redirectFor } from '@/server/queries'

import type { SearchParams } from './hub-route'

export async function brandMetadata(brand: string, searchParams: SearchParams, lang?: string): Promise<Metadata> {
  const page = await getBrandPage(brand, readBrandQuery(await searchParams))
  return page ? brandHead(page, { base: readPublicBase() }, lang) : {}
}

export async function brandScreen(brand: string, searchParams: SearchParams, lang?: string) {
  const query = readBrandQuery(await searchParams)
  const page = await getBrandPage(brand, query)
  if (!page) {
    const moved = await redirectFor('brand', brand)
    if (moved) permanentRedirect(brandPath(moved.to, lang))
    notFound()
  }
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(brandJsonLd(page, { base: readPublicBase() }, lang)) }}
      />
      <BrandViewTracker brand={page.brand.handle} />
      <BrandGallery page={page} query={query} lang={lang} />
    </>
  )
}
