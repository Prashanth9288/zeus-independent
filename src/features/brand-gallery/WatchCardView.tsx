import Link from 'next/link'
import React from 'react'

import { PhotoCredit } from '@/features/legal'
import { watchPath } from '@/lib/seo/paths'
import type { WatchCard } from '@/server/queries'

import { photoSources } from './photo'

// How wide a card is on each screen size, so the browser picks a size that fits.
const SIZES = '(min-width: 64rem) 18rem, (min-width: 40rem) 33vw, 50vw'

export function WatchCardView({ watch, underRetail, eager }: { watch: WatchCard; underRetail: string | null; eager: boolean }) {
  const href = watchPath(watch.brandHandle, watch.handle)
  const { photo } = watch
  return (
    <li data-watch-card className="zi:flex zi:flex-col zi:gap-2 zi:border zi:border-border zi:rounded-md zi:p-3">
      {photo ? (
        <>
          {/* A plain img: the sizes come from the Shopify address itself (photo.ts). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...photoSources(photo.url)}
            alt={photo.alt}
            sizes={SIZES}
            width={480}
            height={600}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className={`zi:w-full zi:h-auto zi:aspect-[4/5] ${photo.fillFrame ? 'zi:object-cover' : 'zi:object-contain'}`}
          />
          <div className="zi:text-sm zi:text-muted-foreground">
            <PhotoCredit credit={photo.credit} sourceUrl={photo.sourceUrl} watchHandle={watch.handle} />
          </div>
        </>
      ) : (
        <p className="zi-text zi-text-muted">No photo yet.</p>
      )}
      <h2 className="zi:m-0 zi:text-base">
        <Link className="zi-link" href={href} scroll={false}>
          {watch.title}
        </Link>
      </h2>
      {watch.reference ? <p className="zi-text zi-text-muted">Ref. {watch.reference}</p> : null}
      {underRetail ? <p className="zi-text">{underRetail}</p> : null}
    </li>
  )
}
