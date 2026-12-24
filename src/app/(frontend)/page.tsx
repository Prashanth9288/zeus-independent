import type { Metadata } from 'next'
import React from 'react'

import { Hub, readHubFilter } from '@/features/hub'
import { InstagramFeed } from '@/features/instagram-feed'
import { hubHead, hubJsonLd, readPublicBase, serializeJsonLd } from '@/lib/seo'
import { getHub } from '@/server/queries'

// A-2.3 (PRD PUB-1): the hub. A thin wrapper (section 4.6): the data comes from getHub() and the page is drawn by
// src/features/hub.
export async function generateMetadata(): Promise<Metadata> {
  return hubHead({ base: readPublicBase() })
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ brands }, params] = await Promise.all([getHub(), searchParams])
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(hubJsonLd({ base: readPublicBase() })) }}
      />
      <Hub brands={brands} filter={readHubFilter(params)} />
      <div className="zi-container">
        <InstagramFeed />
      </div>
    </>
  )
}
