// A-2.4 (PRD PUB-3): the brand page's search, pills, filters and page number live in the address, and all of them go to
// getBrandPage, so a reference on any page is found. Nothing is filtered in the browser.
import { DEFAULT_LANGUAGE } from '@/lib/seo/languages'
import { brandPath } from '@/lib/seo/paths'
import type { BrandPageQuery } from '@/server/queries'

type Params = Record<string, string | string[] | undefined>

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? ''

export function readBrandQuery(params: Params): BrandPageQuery {
  const query: BrandPageQuery = {}
  const search = one(params.q).trim()
  const collection = one(params.collection)
  const audience = one(params.for)
  const production = one(params.status)
  const page = Number(one(params.page))
  if (search) query.search = search.slice(0, 80)
  if (collection) query.collection = collection
  if (audience === 'men' || audience === 'ladies') query.audience = audience
  if (production === 'in_production' || production === 'discontinued') query.production = production
  if (Number.isInteger(page) && page > 1) query.page = page
  return query
}

/** The address of the brand page with these choices. */
export function brandHref(handle: string, query: BrandPageQuery, language: string = DEFAULT_LANGUAGE): string {
  const params = new URLSearchParams()
  if (query.search) params.set('q', query.search)
  if (query.collection) params.set('collection', query.collection)
  if (query.audience) params.set('for', query.audience)
  if (query.production) params.set('status', query.production)
  if (query.page && query.page > 1) params.set('page', String(query.page))
  const text = params.toString()
  return text ? `${brandPath(handle, language)}?${text}` : brandPath(handle, language)
}
