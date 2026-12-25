import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import React from 'react'

import { WatchDetail } from '@/features/watch-detail'
import { readPublicBase, serializeJsonLd, watchHead, watchJsonLd, watchPath } from '@/lib/seo'
import { getWatchPage, redirectFor } from '@/server/queries'

// A-2.3 (PRD PUB-4): the watch page. A thin wrapper (section 4.6) around Person B's WatchDetail. An address that finds
// nothing may hold an old handle of the watch or of its brand.
type Props = { params: Promise<{ brand: string; watch: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand, watch } = await params
  const page = await getWatchPage(brand, watch)
  return page ? watchHead(page, { base: readPublicBase() }) : {}
}

export default async function WatchRoute({ params }: Props) {
  const { brand, watch } = await params
  const page = await getWatchPage(brand, watch)
  if (!page) {
    const [movedWatch, movedBrand] = await Promise.all([redirectFor('watch', watch), redirectFor('brand', brand)])
    if (movedWatch || movedBrand) permanentRedirect(watchPath(movedBrand?.to ?? brand, movedWatch?.to ?? watch))
    notFound()
  }
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(watchJsonLd(page, { base: readPublicBase() })) }}
      />
      <WatchDetail page={page} />
    </>
  )
}
