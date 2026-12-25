// A-2.5: the words of a page head, written by us from the record's own facts.
//
// Rules this file keeps (CLAUDE.md hard stop 8, PRD PUB-12):
//  - Never a brand's or a supplier's own text: a watch has no SEO fields, so its description is built from brand,
//    name, reference and a few structured facts (case material and size, movement, limited number). The watch's
//    free-text `description` field is never read.
//  - Never a price: this file does not read any retail price field.
//  - Every title ends with the site name and fits in 60 characters; every description fits in 160.
//
// The sentences are PROPOSED wording (the owner's final words come with AP-17); they are all in this file.
import type { BrandPage, WatchPage } from '@/server/queries'

import { DEFAULT_LANGUAGE } from './languages'
import { SITE_NAME } from './site'
import { headStrings } from './strings'
import { clip, isBlank, tidy } from './text'

const TITLE_MAX = 60
const DESCRIPTION_MAX = 160
const SUFFIX = ` | ${SITE_NAME}`
const CORE_MAX = TITLE_MAX - SUFFIX.length

/** A page title: the core words (cut at a word if they are too long) and then the site name. */
export const withSiteName = (core: string): string => `${clip(core, CORE_MAX)}${SUFFIX}`

/** The core words with ": Page N" kept at the end even when the words before it have to be cut. */
function withPage(core: string, page: number, tail: string): string {
  if (page <= 1) return core
  return `${clip(core, CORE_MAX - tail.length)}${tail}`
}

export const hubTitle = (language: string = DEFAULT_LANGUAGE): string => withSiteName(headStrings(language).hubTitle)
export const hubDescription = (language: string = DEFAULT_LANGUAGE): string =>
  clip(headStrings(language).hubDescription, DESCRIPTION_MAX)

/** The brand page title: the brand's own search title if it has one, otherwise "<name> watches". */
export function brandTitle(page: BrandPage, language: string = DEFAULT_LANGUAGE): string {
  const { brand } = page
  const words = headStrings(language)
  // The brand's own search copy is written in English: another language builds its own from the facts.
  const own = language === DEFAULT_LANGUAGE && !isBlank(brand.seoTitle)
  const core = own ? tidy(brand.seoTitle as string) : words.brandTitle(brand.name)
  return withSiteName(withPage(core, page.page, words.titlePage(page.page)))
}

/** The brand page description: the brand's own search copy if it has some, otherwise built from its facts. */
export function brandDescription(page: BrandPage, language: string = DEFAULT_LANGUAGE): string {
  const { brand } = page
  const words = headStrings(language)
  const own = language === DEFAULT_LANGUAGE && !isBlank(brand.seoDescription)
  const base = own
    ? tidy(brand.seoDescription as string)
    : words.brandDescription(brand.name, brand.country, brand.referenceCount)
  if (page.page <= 1) return clip(base, DESCRIPTION_MAX)
  const tail = words.descriptionPage(page.page)
  return `${clip(base, DESCRIPTION_MAX - tail.length)}${tail}`
}

/** The watch's name for people and search engines: brand and name, without saying the brand twice. */
export function watchName(page: WatchPage): string {
  const { brandName, title } = page.watch
  return title.toLowerCase().startsWith(brandName.toLowerCase()) ? tidy(title) : tidy(`${brandName} ${title}`)
}

/** The watch's reference with white space tidied, or '' when it has none (so a blank reference is the same as none). */
export const referenceOf = (page: WatchPage): string => (isBlank(page.watch.reference) ? '' : tidy(page.watch.reference as string))

/** The watch page title: name, then the reference in brackets unless the name already holds it. */
export function watchTitle(page: WatchPage): string {
  const name = watchName(page)
  const reference = referenceOf(page)
  const showRef = reference !== '' && !name.toLowerCase().includes(reference.toLowerCase())
  return withSiteName(showRef ? `${name} (${reference})` : name)
}

/** The watch page description, built from the name, the reference and a few structured facts. Never a price. */
export function watchDescription(page: WatchPage): string {
  const { caseMaterial, caseDiameterMm, movement, limitedTo } = page.watch
  const reference = referenceOf(page)
  const first = `${watchName(page)}${reference === '' ? '' : `, reference ${reference}`}.`
  const facts = [
    isBlank(caseMaterial) ? null : `${tidy(caseMaterial as string)} case`,
    typeof caseDiameterMm === 'number' && Number.isFinite(caseDiameterMm) ? `${caseDiameterMm} mm` : null,
    isBlank(movement) ? null : tidy(movement as string),
  ].filter((fact): fact is string => fact !== null)
  const parts = [
    first,
    facts.length > 0 ? `${facts.join(', ')}.` : null,
    typeof limitedTo === 'number' && Number.isFinite(limitedTo) && limitedTo > 0 ? `Limited to ${limitedTo} pieces.` : null,
    'Enquire with Zeus Kicks.',
  ].filter((part): part is string => part !== null)
  return clip(parts.join(' '), DESCRIPTION_MAX)
}

