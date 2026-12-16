// Contract C7: the shapes the page-data functions return. Field names follow plan v2 lines 729 to 742 until B-1.3
// writes team/contracts/data-model.md, and then that file. Phase 2 may only add optional fields (B-2.3); it never
// renames or removes one.

export type EditionType = 'regular' | 'limited' | 'unique' | 'discontinued' | 'unknown'
export type ProductionStatus = 'in_production' | 'discontinued' | 'unique_or_commission' | 'not_confirmed'
export type Audience = 'men' | 'ladies' | 'unisex' | 'unspecified'

// A photo the page may show. A photo taken down (permission removed_on_request) is never returned.
// credit and sourceUrl are provisional until A-1.3 and A-1.7 publish the Images fields.
export type Photo = {
  url: string
  alt: string
  credit: string
  sourceUrl: string
  position: number
  fillFrame: boolean
}

export type HubBrand = {
  handle: string
  name: string
  country: string | null
  tier: string | null
  referenceCount: number
}

export type Hub = { brands: HubBrand[] }

export type BrandSummary = {
  handle: string
  name: string
  country: string | null
  tier: string | null
  story: string | null
  website: string | null
  instagramHandle: string | null
  seoTitle: string | null
  seoDescription: string | null
  referenceCount: number
  // B-2.3 (contract C15, underRetailLine): the brand's "under retail" badge switch and whether the owner ticked its
  // evidence (D7). Optional, so the B-1.4 stand-ins and older callers stay valid; missing means off.
  underRetail?: boolean
  underRetailVerified?: boolean
}

export type CollectionSummary = { handle: string; name: string }

// A card on the brand page. It carries brandHandle and brandName so it can be passed straight to the enquiry
// buttons (EnquiryWatch).
export type WatchCard = {
  handle: string
  brandHandle: string
  brandName: string
  title: string
  subtitle: string | null
  reference: string | null
  collectionHandle: string | null
  editionType: EditionType
  productionStatus: ProductionStatus
  audience: Audience
  photo: Photo | null
}

export type BrandPageQuery = {
  search?: string
  collection?: string
  audience?: Audience
  production?: ProductionStatus
  page?: number
}

export type BrandPage = {
  brand: BrandSummary
  collections: CollectionSummary[]
  items: WatchCard[]
  total: number
  page: number
  pageSize: number
}

export type WatchSpecs = {
  caseMaterial: string | null
  caseDiameterMm: number | null
  caseDiameterText: string | null
  caseText: string | null
  thicknessMm: number | null
  dialColour: string | null
  strap: string | null
  movement: string | null
  calibre: string | null
  powerReserveH: number | null
  waterResistanceM: number | null
  complications: string | null
  limitedTo: number | null
  yearIntroduced: number | null
  yearDiscontinued: number | null
  yearText: string | null
  description: string | null
}

export type WatchRetail = {
  retailPriceUsd: number | null
  retailPriceOriginal: number | null
  retailCurrency: string | null
  retailPriceAsOfText: string | null
  retailSourceUrl: string | null
}

export type WatchDetailData = WatchCard &
  WatchSpecs &
  WatchRetail & {
    modelKey: string | null
    lastChecked: string | null
  }

export type WatchPage = {
  brand: BrandSummary
  watch: WatchDetailData
  photos: Photo[]
  otherVersions: WatchCard[]
}

export type RedirectRow = { kind: 'brand' | 'watch'; from: string; to: string }

export type SitemapEntries = {
  brands: { handle: string; updatedAt: string }[]
  watches: { brandHandle: string; handle: string; updatedAt: string }[]
}
