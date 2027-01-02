// B-2.10 (section 9 "Images"): how the watch page asks for its photos. The Shopify CDN resizes by the `width` parameter
// and sends WebP or AVIF to a browser that accepts it, the same way as Person A's brand cards (A-2.4). The watch page
// shows a photo much larger than a card, so it has its own widths and sizes hint.
// `src` stays the photo's own address (the fallback, and what B-2.6's test pins); every current browser picks from srcSet.
const WIDTHS = [480, 720, 960, 1440]

/** The widest a photo gets: the whole width on a phone, 42rem on a wider screen. A low screen shows it smaller (PhotoGallery). */
export const PHOTO_SIZES = '(min-width: 42rem) 42rem, 100vw'
/** The box kept for a photo before it arrives (the 4:5 shape of the brand cards); the photo fits inside it. */
export const PHOTO_BOX = { width: 960, height: 1200 } as const

export function watchPhotoSources(url: string): { src: string; srcSet?: string } {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { src: url }
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'cdn.shopify.com') return { src: url }
  const at = (width: number): string => {
    const sized = new URL(parsed)
    sized.searchParams.set('width', String(width))
    return sized.toString()
  }
  return { src: url, srcSet: WIDTHS.map((width) => `${at(width)} ${width}w`).join(', ') }
}
