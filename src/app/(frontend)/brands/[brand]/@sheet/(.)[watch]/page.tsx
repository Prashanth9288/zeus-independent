import type { Metadata } from 'next'
import { permanentRedirect } from 'next/navigation'
import React from 'react'

import { WatchDetail, WatchSheet } from '@/features/watch-detail'
import { readPublicBase, watchHead, watchPath } from '@/lib/seo'
import { getWatchPage, redirectFor } from '@/server/queries'

// A-2.4 (PRD PUB-4, contract C7): the detail sheet over the brand page, for a card that was clicked. It shows Person B's
// WatchDetail; no onClose, so closing goes back to the brand page.
type Props = { params: Promise<{ brand: string; watch: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand, watch } = await params
  const page = await getWatchPage(brand, watch)
  return page ? watchHead(page, { base: readPublicBase() }) : {}
}

export default async function WatchSheetRoute({ params }: Props) {
  const { brand, watch } = await params
  const page = await getWatchPage(brand, watch)
  if (!page) {
    // An old link can hold a handle the watch had before (the #zx= script, A-2.11).
    const moved = await redirectFor('watch', watch)
    if (moved) permanentRedirect(watchPath(brand, moved.to))
    return null
  }
  // The sheet itself has no styling: here it is laid over the brand page, as a panel on the right.
  return (
    <div className="zi:fixed zi:inset-0 zi:z-50 zi:flex zi:justify-end zi:bg-ink/40">
      <div className="zi-sheet zi:box-border zi:h-full zi:w-full zi:max-w-2xl zi:overflow-y-auto zi:bg-background">
        <WatchSheet href={watchPath(brand, watch)} title={page.watch.title}>
          <WatchDetail page={page} />
        </WatchSheet>
      </div>
    </div>
  )
}
