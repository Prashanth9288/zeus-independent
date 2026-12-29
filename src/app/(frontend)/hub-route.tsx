// A-2.3 (PRD PUB-1) and A-6.8: the hub, in any language. Not a route of its own: page.tsx and [lang]/page.tsx call it.
import type { Metadata } from 'next'
import React from 'react'

import { Hub, readHubFilter } from '@/features/hub'
import { InstagramFeed } from '@/features/instagram-feed'
import { hubHead, hubJsonLd, readPublicBase, serializeJsonLd } from '@/lib/seo'
import { getHub } from '@/server/queries'

export type SearchParams = Promise<Record<string, string | string[] | undefined>>

export const hubMetadata = (lang?: string): Metadata => hubHead({ base: readPublicBase() }, lang)

export async function hubScreen(searchParams: SearchParams, lang?: string) {
  const [{ brands }, params] = await Promise.all([getHub(), searchParams])
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(hubJsonLd({ base: readPublicBase() }, lang)) }}
      />
      <Hub brands={brands} filter={readHubFilter(params)} lang={lang} />
      <div className="zi-container">
        <InstagramFeed />
      </div>
    </>
  )
}
