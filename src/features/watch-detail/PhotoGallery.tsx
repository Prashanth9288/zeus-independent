import { PhotoCredit } from '@/features/legal'
import type { Photo } from '@/server/queries'

import { PHOTO_BOX, PHOTO_SIZES, watchPhotoSources } from './photo'
import { PhotoStrip } from './PhotoStrip'

// The photos of the watch page, side by side in one strip. Each photo keeps its own credit, source and removal link under
// it (PUB-10, R9). That is also why there are no small copies to choose from: a small copy is a photo without its credit.

// The width of a photo. The height of the screen limits it too (a photo is 4:5), so that a photo is seen whole, with its
// credit, and on a narrow page and in the pop-up the name of the watch still shows under it. The next photo then looks in
// at the edge, which is what says that there is more to see.
const ONE_OF_MANY = 'zi:basis-[min(88%,44svh)] zi:@4xl:basis-[min(100%,64svh)]'
const ONLY_ONE = 'zi:basis-[min(100%,44svh)] zi:@4xl:basis-full'

export function PhotoGallery({
  photos,
  title,
  watchHandle,
}: {
  photos: readonly Photo[]
  title: string
  watchHandle: string
}) {
  if (photos.length === 0) return null
  return (
    <PhotoStrip label={`Photos of ${title}`} count={photos.length}>
      {photos.map((p, n) => (
        <figure
          key={p.url}
          className={`zi:m-0 zi:min-w-0 zi:shrink-0 zi:snap-start ${photos.length > 1 ? ONE_OF_MANY : ONLY_ONE}`}
        >
          {/* A plain img with resized copies from the Shopify CDN (photo.ts). The first photo is the page's main
              content and loads at once; the others wait until they come near the screen (B-2.10). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...watchPhotoSources(p.url)}
            alt={p.alt}
            sizes={PHOTO_SIZES}
            width={PHOTO_BOX.width}
            height={PHOTO_BOX.height}
            loading={n === 0 ? 'eager' : 'lazy'}
            fetchPriority={n === 0 ? 'high' : 'auto'}
            decoding="async"
            className="zi:block zi:rounded-lg zi:bg-muted"
            style={{
              width: '100%',
              maxWidth: '42rem',
              height: 'auto',
              aspectRatio: '4 / 5',
              objectFit: p.fillFrame ? 'cover' : 'contain',
            }}
          />
          <figcaption className="zi-text-muted zi:mt-2 zi:text-sm zi:[&_p]:m-0">
            <PhotoCredit credit={p.credit} sourceUrl={p.sourceUrl} watchHandle={watchHandle} />
          </figcaption>
        </figure>
      ))}
    </PhotoStrip>
  )
}
