import type { Payload, TypedUser } from 'payload'

import type { PhotoPermission } from '@/domain/rules/image-rights'
import { isWebLink } from '@/domain/rules/web-link'

// B-3.5 (P3-03, rule R9; guide section 12 row 30): the photo-rights report. It lists every photo by its permission
// state, then by brand, then by source, with counts, and lists on their own the sources that still have a photo at
// public_credited. Before public launch the owner gets written image-use permission from each of those sources (then
// their photos are set to cleared) or replaces their photos with owned or licensed ones (AP-25). The PRD allows
// credited public photos; this guide keeps the stricter rule for launch.
//
// The states are the four of the photos table (src/collections/Images.ts, Person A's; the type is A's
// src/domain/rules/image-rights.ts, imported only). A photo's source is the site of its source link (sourceUrl):
// the table has no other source field. The report only reads, and never changes a permission: setting a source to
// cleared is the owner's decision, made with written permission. buildRightsReport is pure; loadRightsReport reads
// the tables as the signed-in person, so the tables' own read rules apply.

/** The four permission states, in the order the report shows them. */
export const PERMISSION_STATES = ['public_credited', 'cleared', 'not_cleared', 'removed_on_request'] as const satisfies readonly PhotoPermission[]
// If the photos table ever gains a state that is not listed above, this line stops the typecheck, so no photo can
// drop out of the report without anyone noticing.
const everyStateListed: [Exclude<PhotoPermission, (typeof PERMISSION_STATES)[number]>] extends [never] ? true : never = true
void everyStateListed

/**
 * The source of a photo with no source link, or one that is not a web link naming a site that someone can check
 * (rule src/domain/rules/web-link.ts refuses, for example, IP addresses, WhatsApp links and our own shop).
 */
export const NO_SOURCE = '(no usable source link)'

export type RightsInput = {
  brands: Array<{ id: string; name: string }>
  watches: Array<{ id: string; title: string }>
  images: Array<{
    id: string
    url: string
    watch: string
    brand: string
    position: number
    permission: PhotoPermission
    credit: string | null
    sourceUrl: string | null
  }>
}

export type RightsImage = { id: string; url: string; watch: string; position: number; credit: string | null; sourceUrl: string | null }
export type RightsSource = { source: string; images: RightsImage[] }
export type RightsBrand = { id: string; name: string; count: number; sources: RightsSource[] }
export type RightsState = { state: PhotoPermission; count: number; brands: RightsBrand[] }
/** A source with at least one photo still at public_credited: its brands, how many such photos, and their credits. */
export type SourceToClear = { source: string; brands: string[]; images: number; credits: string[] }
export type RightsReport = { total: number; states: RightsState[]; stillPublicCredited: SourceToClear[] }

/** The site of a source link, in lower case and without a leading "www.", or NO_SOURCE when it is not a web link. */
export function sourceOf(sourceUrl: string | null | undefined): string {
  if (!isWebLink(sourceUrl)) return NO_SOURCE
  try {
    const host = new URL(sourceUrl!).hostname.toLowerCase().replace(/^www\./, '')
    return host === '' ? NO_SOURCE : host
  } catch {
    return NO_SOURCE
  }
}

const byText = (a: string, b: string) => a.localeCompare(b)
/** Sources by name, with NO_SOURCE last. */
const bySource = (a: string, b: string) => Number(a === NO_SOURCE) - Number(b === NO_SOURCE) || byText(a, b)
const creditOf = (credit: string | null): string | null => (credit ?? '').trim() || null

export function buildRightsReport(input: RightsInput): RightsReport {
  const brandName = new Map(input.brands.map((b) => [b.id, b.name]))
  const watchTitle = new Map(input.watches.map((w) => [w.id, w.title]))
  const nameOf = (id: string) => brandName.get(id) ?? `(brand ${id} not found)`

  const states: RightsState[] = PERMISSION_STATES.map((state) => {
    const rows = input.images.filter((i) => i.permission === state)
    const brands = new Map<string, Map<string, RightsImage[]>>()
    for (const i of rows) {
      const sources = brands.get(i.brand) ?? new Map<string, RightsImage[]>()
      brands.set(i.brand, sources)
      const source = sourceOf(i.sourceUrl)
      const list = sources.get(source) ?? []
      sources.set(source, list)
      list.push({
        id: i.id,
        url: i.url,
        watch: watchTitle.get(i.watch) ?? `(watch ${i.watch} not found)`,
        position: i.position,
        credit: creditOf(i.credit),
        sourceUrl: i.sourceUrl,
      })
    }
    return {
      state,
      count: rows.length,
      brands: [...brands]
        .map(([id, sources]) => ({
          id,
          name: nameOf(id),
          count: [...sources.values()].reduce((n, list) => n + list.length, 0),
          sources: [...sources]
            .sort(([a], [b]) => bySource(a, b))
            .map(([source, images]) => ({
              source,
              images: images.sort((a, b) => byText(a.watch, b.watch) || a.position - b.position || byText(a.url, b.url)),
            })),
        }))
        .sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)),
    }
  })

  // Brands are kept by id (two brands may share a name; only the handle is unique) and named at the end.
  const toClear = new Map<string, { brands: Set<string>; images: number; credits: Set<string> }>()
  for (const i of input.images) {
    if (i.permission !== 'public_credited') continue
    const source = sourceOf(i.sourceUrl)
    const entry = toClear.get(source) ?? { brands: new Set<string>(), images: 0, credits: new Set<string>() }
    toClear.set(source, entry)
    entry.brands.add(i.brand)
    entry.images += 1
    const credit = creditOf(i.credit)
    if (credit !== null) entry.credits.add(credit)
  }
  const stillPublicCredited = [...toClear]
    .sort(([a], [b]) => bySource(a, b))
    .map(([source, e]) => ({ source, brands: [...e.brands].map(nameOf).sort(byText), images: e.images, credits: [...e.credits].sort(byText) }))

  return { total: input.images.length, states, stillPublicCredited }
}

const idOf = (value: unknown): string =>
  value !== null && typeof value === 'object' && 'id' in value ? String((value as { id: unknown }).id) : String(value)

/** Reads every photo, brand and watch as `user` (never overriding the read rules) and builds the report. */
export async function loadRightsReport(payload: Payload, user: TypedUser): Promise<RightsReport> {
  const all = { pagination: false, depth: 0, overrideAccess: false, user } as const
  const [images, brands, watches] = await Promise.all([
    payload.find({
      collection: 'images',
      ...all,
      select: { watch: true, brand: true, url: true, position: true, permission: true, credit: true, sourceUrl: true },
    }),
    payload.find({ collection: 'brands', ...all, select: { name: true } }),
    payload.find({ collection: 'watches', ...all, select: { title: true } }),
  ])
  return buildRightsReport({
    brands: brands.docs.map((b) => ({ id: String(b.id), name: b.name })),
    watches: watches.docs.map((w) => ({ id: String(w.id), title: w.title })),
    images: images.docs.map((i) => ({
      id: String(i.id),
      url: i.url,
      watch: idOf(i.watch),
      brand: idOf(i.brand),
      position: i.position,
      permission: i.permission,
      credit: i.credit ?? null,
      sourceUrl: i.sourceUrl ?? null,
    })),
  })
}
