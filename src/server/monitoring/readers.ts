import type { Payload } from 'payload'

import { isPhotoVisible, type PhotoPermission } from '@/domain/rules/image-rights'

import type { PhotoAddress } from './photo-addresses'

// B-3.4 (guide finding 36): the two readers the daily run needs. They read as a job (overrideAccess: the same public
// view the pages use, not a person's rights) and return plain values, so the checks stay free of the database.

/** The photo permissions the pages show (the same two as the page-data layer, src/server/queries/read.ts). */
const SHOWABLE_PERMISSIONS = ['public_credited', 'cleared']
/** Rows of the photos table read at a time: a long catalogue is read page by page, never all at once. */
export const PHOTO_PAGE_SIZE = 500

const job = { depth: 0, overrideAccess: true } as const

type Id = number | string

/** A relation as the id it holds, whether the row gives the number, the text or the filled-in record. */
function idOf(value: unknown): Id {
  return value !== null && typeof value === 'object' && 'id' in value ? (value as { id: Id }).id : (value as Id)
}

/**
 * Every photo address the pages may show, each with the handle of its watch: all of them, a page of rows at a time
 * (Payload's default is ten). A photo counts when its permission shows it, it has a credit line and a source link
 * (rule R9), and its watch and the watch's brand are active: the public view, and only that.
 */
export async function listShownPhotos(payload: Pick<Payload, 'find'>, pageSize: number = PHOTO_PAGE_SIZE): Promise<PhotoAddress[]> {
  const brands = await payload.find({ collection: 'brands', where: { status: { equals: 'active' } }, select: {}, pagination: false, ...job })
  const activeBrands = new Set(brands.docs.map((brand) => String(brand.id)))
  const shown: PhotoAddress[] = []
  for (let page = 1; ; page += 1) {
    const found = await payload.find({
      collection: 'images',
      where: { permission: { in: SHOWABLE_PERMISSIONS } },
      select: { url: true, watch: true, permission: true, credit: true, sourceUrl: true },
      sort: 'id',
      limit: pageSize,
      page,
      ...job,
    })
    const visible = found.docs.filter((photo) =>
      isPhotoVisible({ permission: photo.permission as PhotoPermission, credit: photo.credit ?? null, sourceUrl: photo.sourceUrl ?? null }),
    )
    if (visible.length > 0) {
      // The ids keep the type the row gave them (number or text), as the page-data layer's own reads do.
      const watchIds = [...new Map(visible.map((photo) => [String(idOf(photo.watch)), idOf(photo.watch)])).values()]
      const watches = await payload.find({
        collection: 'watches',
        where: { and: [{ id: { in: watchIds } }, { status: { equals: 'active' } }] },
        select: { handle: true, brand: true },
        pagination: false,
        ...job,
      })
      const handleOf = new Map(
        watches.docs.filter((watch) => activeBrands.has(String(idOf(watch.brand)))).map((watch) => [String(watch.id), watch.handle]),
      )
      for (const photo of visible) {
        const watch = handleOf.get(String(idOf(photo.watch)))
        if (watch !== undefined) shown.push({ url: photo.url, watch })
      }
    }
    // A page that comes back empty ends the read, even if the answer claims there is more.
    if (!found.hasNextPage || found.docs.length === 0) break
  }
  return shown
}

/** The enquiry clicks stored from `fromIso` (included) to `toIso` (excluded): never a sell click or a quote request. */
export async function countEnquiryClicks(payload: Pick<Payload, 'count'>, fromIso: string, toIso: string): Promise<number> {
  const { totalDocs } = await payload.count({
    collection: 'leads',
    where: { and: [{ type: { equals: 'enquiry' } }, { createdAt: { greater_than_equal: fromIso } }, { createdAt: { less_than: toIso } }] },
    overrideAccess: true,
  })
  return totalDocs
}
