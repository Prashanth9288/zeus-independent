// A-2.5 (PRD PUB-12): JSON-LD structured data for the hub, a brand page and a watch page.
//
// NO PRICE OFFER, ever (CLAUDE.md hard stop 8; PRD: "Product without offers"). A watch is described as a Product with
// a name, brand, reference and photos, and that is all: this file builds no offer, price, currency or availability, and
// it never reads a retail price field. tests/unit/seo/seo.test.ts checks both what comes out (with a watch that has a
// retail price) and the code itself.
//
// A brand's or supplier's own text is never copied: a watch's description is the one built in copy.ts from the
// record's facts. A brand's website is added only when it is a safe web link (src/domain/rules/web-link.ts).
import { isWebLink } from '@/domain/rules/web-link'
import type { BrandPage, WatchPage } from '@/server/queries'

import { watchDescription, watchName, referenceOf } from './copy'
import { addressOf, brandAddress, watchAddress } from './head'
import { hubPath } from './paths'
import { SITE_NAME } from './site'
import { isBlank, tidy } from './text'

const CONTEXT = 'https://schema.org'

export type JsonLdOptions = { base: string }
export type JsonLd = Record<string, unknown>

export function hubJsonLd(options: JsonLdOptions, language?: string): JsonLd {
  return { '@context': CONTEXT, '@type': 'CollectionPage', name: SITE_NAME, url: addressOf(options, hubPath(language)) }
}

export function brandJsonLd(page: BrandPage, options: JsonLdOptions, language?: string): JsonLd {
  const { brand } = page
  const about: JsonLd = { '@type': 'Brand', name: brand.name }
  if (isWebLink(brand.website)) about.url = brand.website
  return {
    '@context': CONTEXT,
    '@type': 'CollectionPage',
    name: `${brand.name} watches`,
    url: brandAddress(options, page, language),
    about,
  }
}

export function watchJsonLd(page: WatchPage, options: JsonLdOptions): JsonLd {
  const { watch, photos } = page
  const data: JsonLd = {
    '@context': CONTEXT,
    '@type': 'Product',
    name: watchName(page),
    url: watchAddress(options, page),
    description: watchDescription(page),
    brand: { '@type': 'Brand', name: watch.brandName },
  }
  const reference = referenceOf(page)
  if (reference !== '') data.mpn = reference
  if (photos.length > 0) data.image = photos.map((photo) => photo.url)
  if (!isBlank(watch.caseMaterial)) data.material = tidy(watch.caseMaterial as string)
  return data
}

// The characters that could end a <script> block or break the script: the angle brackets, the ampersand and the two
// line separators (built from code points, because a raw line separator inside a regular expression is a syntax
// error). They can only appear inside a JSON string, where a \u escape means the same thing, so the data is unchanged.
const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029)
const UNSAFE_IN_SCRIPT = new RegExp(`[<>&${LINE_SEPARATORS}]`, 'g')

/** JSON text that is safe to put inside <script type="application/ld+json">: no "<", ">", "&" or line separator. */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(UNSAFE_IN_SCRIPT, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}
