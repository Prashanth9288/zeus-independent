// A-2.5: the words of a page head, written by us from the record's own facts.
//
// Rules this file keeps (CLAUDE.md hard stop 8, PRD PUB-12):
//  - Never a brand's or a supplier's own text: a watch has no SEO fields, so its description is built from brand,
//    name, reference and a few structured facts (case material and size, movement, limited number). The watch's
//    free-text `description` field is never read.
//  - Never a price: this file does not read any retail price field.
//  - A title fits in 60 characters and ends with the site name, except where the owner decided otherwise (below). Every
//    description fits in 160.
//
// The owner approved this wording on 26 December 2026 (AP-17, issue 97), with four rules: a watch title leaves out the
// site name and never loses its reference; "Rest of world" is not named as a country; one piece is "1 piece"; and a
// brand's own title may have 70 characters.
import type { BrandPage, WatchPage } from '@/server/queries'

import { DEFAULT_LANGUAGE } from './languages'
import { SITE_NAME } from './site'
import { headStrings } from './strings'
import { clip, isBlank, tidy } from './text'

const TITLE_MAX = 60
/** For a brand's own search title only (issue 97, rule 4). */
const OWN_TITLE_MAX = 70
const DESCRIPTION_MAX = 160
const SUFFIX = ` | ${SITE_NAME}`
const CORE_MAX = TITLE_MAX - SUFFIX.length

/** A page title: the core words (cut at a word if they are too long) and then the site name. */
export const withSiteName = (core: string): string => `${clip(core, CORE_MAX)}${SUFFIX}`

/** The words cut to max characters, with ": Page N" kept at the end even when the words before it have to be cut. */
function withPage(core: string, page: number, tail: string, max: number): string {
  if (page <= 1) return clip(core, max)
  return `${clip(core, max - tail.length)}${tail}`
}

/** A brand's own title without the site name, which the shop's saved titles already end with. */
function withoutSiteName(title: string | null): string {
  const clean = tidy(title ?? '')
  const ending = `| ${SITE_NAME}`
  return clean.toLowerCase().endsWith(ending.toLowerCase()) ? tidy(clean.slice(0, -ending.length)) : clean
}

export const hubTitle = (language: string = DEFAULT_LANGUAGE): string => withSiteName(headStrings(language).hubTitle)
export const hubDescription = (language: string = DEFAULT_LANGUAGE): string =>
  clip(headStrings(language).hubDescription, DESCRIPTION_MAX)

/** The brand page title: the brand's own search title if it has one, otherwise "<name> watches". */
export function brandTitle(page: BrandPage, language: string = DEFAULT_LANGUAGE): string {
  const { brand } = page
  const words = headStrings(language)
  const tail = words.titlePage(page.page)
  // The brand's own search copy is written in English: another language builds its own from the facts.
  const own = language === DEFAULT_LANGUAGE ? withoutSiteName(brand.seoTitle) : ''
  if (own === '') return withSiteName(withPage(words.brandTitle(brand.name), page.page, tail, CORE_MAX))
  const title = withPage(own, page.page, tail, OWN_TITLE_MAX)
  return title.length + SUFFIX.length <= OWN_TITLE_MAX ? `${title}${SUFFIX}` : title
}

/** The store files brands it has no country for under this name. It is not a country, so the sentence leaves it out. */
const NO_COUNTRY = 'rest of world'

/** The brand page description: the brand's own search copy if it has some, otherwise built from its facts. */
export function brandDescription(page: BrandPage, language: string = DEFAULT_LANGUAGE): string {
  const { brand } = page
  const words = headStrings(language)
  const own = language === DEFAULT_LANGUAGE && !isBlank(brand.seoDescription)
  const country = tidy(brand.country ?? '').toLowerCase() === NO_COUNTRY ? null : brand.country
  const base = own
    ? tidy(brand.seoDescription as string)
    : words.brandDescription(brand.name, country, brand.referenceCount)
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

/**
 * The watch page title: name, then the reference in brackets unless the name already holds it. When that is too long the
 * name is cut and never the reference, because the reference is what tells two watches of one name apart. It has no site
 * name, which would take that room.
 */
export function watchTitle(page: WatchPage): string {
  const name = watchName(page)
  const reference = referenceOf(page)
  const holdsRef = (text: string) => text.toLowerCase().includes(reference.toLowerCase())
  const cut = clip(name, TITLE_MAX)
  // With no reference this is always true: every text holds the empty one.
  if (holdsRef(cut)) return cut
  const tail = ` (${reference})`
  const whole = `${name}${tail}`
  if (whole.length <= TITLE_MAX && !holdsRef(name)) return whole
  const room = TITLE_MAX - tail.length
  // A reference that fills the title by itself leaves no room for a name.
  return room > 1 ? `${clip(name, room)}${tail}` : clip(reference, TITLE_MAX)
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
    typeof limitedTo === 'number' && Number.isFinite(limitedTo) && limitedTo > 0
      ? `Limited to ${limitedTo} ${limitedTo === 1 ? 'piece' : 'pieces'}.`
      : null,
    'Enquire with Zeus Kicks.',
  ].filter((part): part is string => part !== null)
  return clip(parts.join(' '), DESCRIPTION_MAX)
}

