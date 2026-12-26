// A-2.5: where each kind of page lives, in ONE place. These paths are PROPOSED by A-2.5 (the guide fixes only the
// /apps/zi/ prefix, AP-29): A-2.3 and A-2.4 build the route files to match, and the sitemap, the canonical address and
// the JSON-LD all read them, so a change here moves every one of them together. Written down in
// team/contracts/pages-and-photos.md.
//
// A handle is lower case, digits, "-" and "_" (src/domain/rules/handle.ts), but these builders encode whatever they are
// given, so a handle can never add a slash, a query or a hash to an address.

import { DEFAULT_LANGUAGE, languagePrefix } from './languages'

const segment = (handle: string): string => encodeURIComponent(handle)

/** The hub: the front page of the site, or of a language (A-6.8). */
export const hubPath = (language: string = DEFAULT_LANGUAGE): string => languagePrefix(language) || '/'

/** A brand's page. */
export const brandPath = (brandHandle: string, language: string = DEFAULT_LANGUAGE): string =>
  `${languagePrefix(language)}/brands/${segment(brandHandle)}`

/** A watch's page, under its brand. */
export const watchPath = (brandHandle: string, handle: string): string =>
  `/brands/${segment(brandHandle)}/${segment(handle)}`

/** The compare page (B-6.9); the watches chosen are in ?w=. Never in the sitemap. */
export const comparePath = (): string => '/compare'
