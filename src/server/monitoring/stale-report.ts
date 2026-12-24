import type { Payload, TypedUser } from 'payload'

import type { LinkRecord } from './link-check'

// B-5.4 (PRD ADM-8): the stale-data report. Three lists for the owner:
//  - notes past their refresh date: a watch whose nextMarketRefresh or nextRetailRefresh is today or earlier
//    (B-5.2's scheduler sets those dates; until it runs they are set by hand or by the import);
//  - broken or blocked links: what the link check (link-check.ts) last found for each photo and source address;
//  - brands with no anchor data: a brand none of whose watches has a dated retail price, either a brand list price
//    in price-points (it always has a date) or a retail price on the watch with its "as of" text filled in.
// Archived brands and watches are left out of every list. buildStaleReport is pure; loadStaleReport reads the tables
// as the signed-in person, so the table's own read rules apply.

export type StaleInput = {
  /** Today, YYYY-MM-DD (UTC). */
  today: string
  brands: Array<{ id: string; name: string; status: string }>
  watches: Array<{
    id: string
    title: string
    brand: string
    status: string
    nextMarketRefresh?: string | null
    nextRetailRefresh?: string | null
    retailPriceUsd?: number | null
    retailPriceAsOfText?: string | null
  }>
  /** The brand list prices in price-points (kind brand_list_price). */
  retailPricePoints: Array<{ watch: string; date: string }>
  linkChecks: LinkRecord[]
}

export type StaleNote = { watch: string; title: string; kind: 'market' | 'retail'; due: string }
export type StaleReport = {
  notes: StaleNote[]
  links: LinkRecord[]
  brandsWithoutAnchor: Array<{ id: string; name: string; watches: number }>
}

const ARCHIVED = 'archived'

/** The YYYY-MM-DD of a stored date, or nothing when it cannot be read. */
function dayOf(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return undefined
  return new Date(value).toISOString().slice(0, 10)
}

export function buildStaleReport(input: StaleInput): StaleReport {
  const watches = input.watches.filter((w) => w.status !== ARCHIVED)

  const notes: StaleNote[] = []
  for (const w of watches) {
    for (const [kind, value] of [['market', w.nextMarketRefresh], ['retail', w.nextRetailRefresh]] as const) {
      const due = dayOf(value)
      if (due !== undefined && due <= input.today) notes.push({ watch: w.id, title: w.title, kind, due })
    }
  }
  notes.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title))

  const links = input.linkChecks.filter((l) => l.state !== 'ok')

  const anchored = new Set(input.retailPricePoints.filter((p) => dayOf(p.date) !== undefined).map((p) => p.watch))
  for (const w of watches)
    if (typeof w.retailPriceUsd === 'number' && (w.retailPriceAsOfText ?? '').trim() !== '') anchored.add(w.id)
  const brandsWithoutAnchor = input.brands
    .filter((b) => b.status !== ARCHIVED)
    .map((b) => ({ brand: b, own: watches.filter((w) => w.brand === b.id) }))
    .filter(({ own }) => !own.some((w) => anchored.has(w.id)))
    .map(({ brand, own }) => ({ id: brand.id, name: brand.name, watches: own.length }))

  return { notes, links, brandsWithoutAnchor }
}

const idOf = (value: unknown): string =>
  value !== null && typeof value === 'object' && 'id' in value ? String((value as { id: unknown }).id) : String(value)

/** Reads every row the report needs as `user` (never overriding the read rules) and builds the report. */
export async function loadStaleReport(payload: Payload, user: TypedUser, today: string): Promise<StaleReport> {
  const all = { pagination: false, depth: 0, overrideAccess: false, user } as const
  const [brands, watches, prices, checks] = await Promise.all([
    payload.find({ collection: 'brands', ...all, where: { status: { not_equals: ARCHIVED } }, select: { name: true, status: true } }),
    payload.find({
      collection: 'watches',
      ...all,
      where: { status: { not_equals: ARCHIVED } },
      select: { title: true, brand: true, status: true, nextMarketRefresh: true, nextRetailRefresh: true, retailPriceUsd: true, retailPriceAsOfText: true },
    }),
    payload.find({ collection: 'price-points', ...all, where: { kind: { equals: 'brand_list_price' } }, select: { watch: true, date: true } }),
    payload.find({ collection: 'link-checks', ...all, where: { state: { not_equals: 'ok' } }, sort: '-lastChecked' }),
  ])
  return buildStaleReport({
    today,
    brands: brands.docs.map((b) => ({ id: String(b.id), name: b.name, status: b.status })),
    watches: watches.docs.map((w) => ({
      id: String(w.id),
      title: w.title,
      brand: idOf(w.brand),
      status: w.status,
      nextMarketRefresh: w.nextMarketRefresh,
      nextRetailRefresh: w.nextRetailRefresh,
      retailPriceUsd: w.retailPriceUsd,
      retailPriceAsOfText: w.retailPriceAsOfText,
    })),
    retailPricePoints: prices.docs.map((p) => ({ watch: idOf(p.watch), date: p.date })),
    linkChecks: checks.docs.map((c) => ({
      url: c.url,
      kind: c.kind,
      state: c.state,
      status: c.status ?? null,
      reason: c.reason ?? '',
      lastChecked: c.lastChecked,
    })),
  })
}
