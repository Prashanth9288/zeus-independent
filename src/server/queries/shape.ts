import { isValidHandle } from '../../domain/rules/handle'
import { isPhotoVisible, type PhotoPermission } from '../../domain/rules/image-rights'
import type { Audience, BrandPageQuery, Photo, ProductionStatus } from './types'

// B-2.3: the pure parts of the page-data layer: page numbers, search text and which photos a page may show.

/** Cards per brand page (contract C7); BrandPage.pageSize carries the same number. */
export const BRAND_PAGE_SIZE = 24

/** Longest search text sent to the database. */
export const SEARCH_MAX = 100

/** The highest page asked of the database: 240,000 cards, far past any brand, and an offset the database can hold. */
export const MAX_PAGE = 10_000

/**
 * A page number as the pages pass it: anything that is not a finite number of at least 1 is page 1, and anything past
 * MAX_PAGE is MAX_PAGE (an address such as ?page=99999999999999999999 must not reach the database as an offset).
 */
export function pageNumber(page: number | undefined): number {
  if (page === undefined || !Number.isFinite(page)) return 1
  return Math.min(MAX_PAGE, Math.max(1, Math.floor(page)))
}

/** The search text as typed: trimmed, spaces collapsed, cut to SEARCH_MAX characters; empty means no search. */
export function normaliseSearch(text: string | undefined): string | undefined {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_MAX)
  return clean === '' ? undefined : clean
}

/**
 * The search text as a literal for the database's `contains` (ilike): `%` and `_` match only themselves, and the
 * escape sign `\` is escaped too, so a search for "%" or "_" does not match every reference.
 */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (sign) => `\\${sign}`)
}

/** The audience buttons of the brand page, in their order (BrandPage.audiences, AP-17). */
export const AUDIENCE_BUTTONS = ['ladies', 'men'] as const

const AUDIENCES: readonly Audience[] = ['men', 'ladies', 'unisex', 'unspecified']
const PRODUCTION: readonly ProductionStatus[] = ['in_production', 'discontinued', 'unique_or_commission', 'not_confirmed']

/**
 * The brand-page query as it is used and cached. The values come from an address (anyone can type them), so a filter
 * value that is not one of the known ones, or a collection that is not a valid handle, is dropped rather than sent to
 * the database; the search text and the page number are normalised.
 */
export function cleanBrandPageQuery(query: BrandPageQuery): BrandPageQuery {
  const known = <T extends string>(list: readonly T[], value: unknown): T | undefined =>
    list.includes(value as T) ? (value as T) : undefined
  return {
    search: normaliseSearch(query.search),
    collection: isValidHandle(query.collection) ? query.collection : undefined,
    audience: known(AUDIENCES, query.audience),
    production: known(PRODUCTION, query.production),
    page: pageNumber(query.page),
  }
}

export type StoredPhoto = {
  url: string
  alt?: string | null
  credit?: string | null
  sourceUrl?: string | null
  position?: number | null
  fillFrame?: boolean | null
  permission: string
}

/**
 * Rule R9: only the photos a page may show (permission public_credited or cleared, a credit line and a web-link source,
 * Person A's isPhotoVisible), in position order, shaped for the page. A taken-down photo (removed_on_request) and an
 * uncleared one never come back.
 */
export function visiblePhotos(rows: readonly StoredPhoto[]): Photo[] {
  return rows
    .filter((row) =>
      isPhotoVisible({ permission: row.permission as PhotoPermission, credit: row.credit ?? null, sourceUrl: row.sourceUrl ?? null }),
    )
    .map((row) => ({
      url: row.url,
      alt: row.alt ?? '',
      credit: row.credit ?? '',
      sourceUrl: row.sourceUrl ?? '',
      position: row.position ?? 0,
      fillFrame: row.fillFrame === true,
    }))
    .sort((a, b) => a.position - b.position)
}
