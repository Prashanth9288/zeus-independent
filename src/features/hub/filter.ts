// A-2.3 (PRD PUB-1): the hub's search and filters. They are read from the address (?q=&tier=&country=), so a filtered
// list can be shared and works without JavaScript. Pure functions, no React.
import type { HubBrand } from '@/server/queries'

export type HubFilter = { q: string; tier: string; country: string }

const MAX_SEARCH = 80

const one = (value: string | string[] | undefined): string =>
  ((Array.isArray(value) ? value[0] : value) ?? '').slice(0, MAX_SEARCH)

export function readHubFilter(params: Record<string, string | string[] | undefined>): HubFilter {
  return { q: one(params.q), tier: one(params.tier), country: one(params.country) }
}

const inOrder = (values: (string | null)[]): string[] =>
  [...new Set(values.filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, 'en'))

export function hubOptions(brands: HubBrand[]): { tiers: string[]; countries: string[] } {
  return { tiers: inOrder(brands.map((b) => b.tier)), countries: inOrder(brands.map((b) => b.country)) }
}

export function filterBrands(brands: HubBrand[], { q, tier, country }: HubFilter): HubBrand[] {
  const search = q.trim().toLocaleLowerCase('en')
  return brands.filter(
    (b) =>
      (!search || b.name.toLocaleLowerCase('en').includes(search)) &&
      (!tier || b.tier === tier) &&
      (!country || b.country === country),
  )
}
