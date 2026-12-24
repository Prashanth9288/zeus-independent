// A-2.4: photo sizes built from the Shopify CDN address (not next/image's default loader, which needs next.config.ts).
// The CDN resizes by the `width` parameter and serves WebP or AVIF to a browser that accepts it.
const WIDTHS = [240, 360, 480, 720, 960]
const DEFAULT_WIDTH = 480

export function photoSources(url: string): { src: string; srcSet?: string } {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { src: url }
  }
  if (parsed.hostname !== 'cdn.shopify.com') return { src: url }
  const at = (width: number): string => {
    const sized = new URL(parsed)
    sized.searchParams.set('width', String(width))
    return sized.toString()
  }
  return { src: at(DEFAULT_WIDTH), srcSet: WIDTHS.map((width) => `${at(width)} ${width}w`).join(', ') }
}
