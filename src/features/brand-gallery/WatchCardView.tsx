import Link from 'next/link'
import React from 'react'

import { PhotoCredit } from '@/features/legal'
import { DEFAULT_LANGUAGE } from '@/lib/seo/languages'
import { watchPath } from '@/lib/seo/paths'
import type { WatchCard } from '@/server/queries'

import { MarketLines } from './MarketLines'
import { photoSources } from './photo'
import { brandStrings } from './strings'

// How wide a card is on each screen size, so the browser picks a size that fits.
const SIZES = '(min-width: 64rem) 18rem, (min-width: 40rem) 33vw, 50vw'

/** The case size: the measured millimetres, or else the words the source used. */
function sizeOf({ caseDiameterMm: mm, caseDiameterText: text }: WatchCard, inMm: (mm: number) => string): string | null {
  if (typeof mm === 'number' && Number.isFinite(mm) && mm > 0) return inMm(mm)
  return text?.trim() || null
}

type Props = { watch: WatchCard; underRetail: string | null; eager: boolean; lang?: string }

export function WatchCardView({ watch, underRetail, eager, lang = DEFAULT_LANGUAGE }: Props) {
  const words = brandStrings(lang)
  // The watch page is not in other languages yet (B-6.11), so a card opens the English one.
  const href = watchPath(watch.brandHandle, watch.handle)
  const { photo } = watch
  const size = sizeOf(watch, words.size)
  return (
    <li data-watch-card className="zi-card">
      {photo ? (
        <div className="zi-card-photo">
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
            className={`zi:block zi:w-full zi:h-auto zi:aspect-[4/5] ${photo.fillFrame ? 'zi:object-cover' : 'zi:object-contain'}`}
          />
        </div>
      ) : null}
      <div className="zi-card-body">
        {photo ? null : <p className="zi-text zi-text-muted">{words.noPhoto}</p>}
        <h2 className="zi-card-title">
          <Link className="zi-link" href={href} scroll={false}>
            {watch.title}
          </Link>
        </h2>
        {watch.reference ? <p className="zi-text zi-text-muted">{words.reference(watch.reference)}</p> : null}
        {size ? (
          <p data-size className="zi-text zi-text-muted">
            {size}
          </p>
        ) : null}
        {/* PRD PUB-5: a flagged brand's card says "Under retail" in place of the estimate. */}
        {underRetail ? (
          <p className="zi-text">{words.underRetail}</p>
        ) : watch.marketNote ? (
          <MarketLines note={watch.marketNote} lang={lang} />
        ) : null}
        {photo ? (
          <div className="zi:text-sm zi:text-muted-foreground">
            <PhotoCredit credit={photo.credit} sourceUrl={photo.sourceUrl} watchHandle={watch.handle} />
          </div>
        ) : null}
      </div>
    </li>
  )
}
