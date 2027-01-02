// Contract C7: the shapes the page-data functions return. Field names follow plan v2 lines 729 to 742 until B-1.3
// writes team/contracts/data-model.md, and then that file. Phase 2 may only add optional fields (B-2.3); it never
// renames or removes one.

export type EditionType = 'regular' | 'limited' | 'unique' | 'discontinued' | 'unknown'
export type ProductionStatus = 'in_production' | 'discontinued' | 'unique_or_commission' | 'not_confirmed'
export type Audience = 'men' | 'ladies' | 'unisex' | 'unspecified'

// A photo the page may show. A photo taken down (permission removed_on_request) is never returned.
// credit and sourceUrl are the Images fields of the same names (src/collections/Images.ts).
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
  // B-2.6: the brand's in-store stock page, when it has one. The watch page shows it only where the brand policy
  // allows a stock link (never Patek Philippe or Audemars Piguet, rule R3). Optional; missing means none.
  stockUrl?: string | null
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
  // For A-2.4 (PRD PUB-5: the card shows the size, the market chip and the estimate line). Optional (contract C7:
  // Phase 2 only adds optional fields); missing or null both mean none. The size is the watch page's own two fields.
  // marketNote is the watch's latest market note, the same shape as WatchPage.marketNote: the estimate is lowUsd to
  // highUsd (in US dollars; show it through Money), the chip is position and basis. The real page data and the
  // stand-ins always fill all three on brand page and other-version cards.
  caseDiameterMm?: number | null
  caseDiameterText?: string | null
  marketNote?: MarketNoteView | null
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
  // AP-17: the Ladies and Men buttons this brand can fill, in the order of the buttons. A button that is not in the list
  // is hidden: the whole brand has no active watch marked that way, whatever the search or filter in use. Optional;
  // missing means not known, so show both.
  audiences?: ('ladies' | 'men')[]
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

// The watch page keeps its market note once, in WatchPage.marketNote, so its watch has no marketNote of its own.
export type WatchDetailData = Omit<WatchCard, 'marketNote'> &
  WatchSpecs &
  WatchRetail & {
    modelKey: string | null
    lastChecked: string | null
  }

export type MarketBasis = 'brand_list_price' | 'auction_results' | 'dealer_listings' | 'mixed'

// B-2.6: the latest market note of a watch (PRD 7.1, market-notes), as the watch page shows it. `date` is the
// calendar day, YYYY-MM-DD. `scope` 'model' means the note covers the whole model in all its versions.
export type MarketNoteView = {
  lowUsd: number | null
  highUsd: number | null
  date: string
  basis: MarketBasis
  sources: string[]
  position: 'above' | 'around' | 'below' | null
  scope: 'reference' | 'model' | null
}

// B-2.6: one stored yearly price (value-history); the value chart draws exactly these, nothing between or beyond.
export type ValuePoint = { year: number; usd: number }

export type WatchPage = {
  brand: BrandSummary
  watch: WatchDetailData
  photos: Photo[]
  otherVersions: WatchCard[]
  // B-2.6, optional (contract C7: Phase 2 only adds optional fields): missing means none.
  marketNote?: MarketNoteView | null
  valueHistory?: ValuePoint[]
}

export type RedirectRow = { kind: 'brand' | 'watch'; from: string; to: string }

export type SitemapEntries = {
  brands: { handle: string; updatedAt: string }[]
  watches: { brandHandle: string; handle: string; updatedAt: string }[]
}
