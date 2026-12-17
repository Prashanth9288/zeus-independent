// B-1.4 stand-in data: made-up brands and watches so Person A can build pages before the real queries (B-2.3).
// No real brand, price or person appears here. It includes records that must never be returned (a draft watch,
// a draft brand and its watch) so the stand-ins already behave like the real "active records only" queries.
import type {
  Audience,
  BrandSummary,
  CollectionSummary,
  EditionType,
  MarketNoteView,
  Photo,
  ProductionStatus,
  RedirectRow,
  ValuePoint,
  WatchDetailData,
} from './types'

type Status = 'draft' | 'active' | 'archived'

export type SampleBrand = BrandSummary & { status: Status; updatedAt: string; collections: CollectionSummary[] }
export type SampleWatch = WatchDetailData & { status: Status; updatedAt: string; photos: Photo[] }

const UPDATED = '2026-12-01T00:00:00.000Z'

const brand = (handle: string, name: string, status: Status, collections: CollectionSummary[]): SampleBrand => ({
  handle,
  name,
  country: 'Switzerland',
  tier: 'Independent',
  story: `${name} is a made-up brand used as sample data.`,
  website: `https://example.com/${handle}`,
  instagramHandle: null,
  seoTitle: null,
  seoDescription: null,
  referenceCount: 0,
  status,
  updatedAt: UPDATED,
  collections,
})

const photo = (watchHandle: string, brandName: string): Photo => ({
  url: `https://cdn.shopify.com/s/files/sample/${watchHandle}.jpg`,
  alt: `${brandName} sample watch ${watchHandle}`,
  credit: brandName,
  sourceUrl: `https://example.com/photos/${watchHandle}`,
  position: 1,
  fillFrame: false,
})

type WatchSeed = {
  handle: string
  brand: SampleBrand
  title: string
  reference: string
  collectionHandle: string | null
  audience: Audience
  productionStatus: ProductionStatus
  editionType: EditionType
  modelKey?: string | null
  status?: Status
}

const watch = (seed: WatchSeed): SampleWatch => ({
  handle: seed.handle,
  brandHandle: seed.brand.handle,
  brandName: seed.brand.name,
  title: seed.title,
  subtitle: null,
  reference: seed.reference,
  collectionHandle: seed.collectionHandle,
  editionType: seed.editionType,
  productionStatus: seed.productionStatus,
  audience: seed.audience,
  photo: photo(seed.handle, seed.brand.name),
  caseMaterial: 'Steel',
  caseDiameterMm: 39,
  caseDiameterText: null,
  caseText: null,
  thicknessMm: null,
  dialColour: 'Blue',
  strap: null,
  movement: 'Manual winding',
  calibre: null,
  powerReserveH: null,
  waterResistanceM: null,
  complications: null,
  limitedTo: seed.editionType === 'limited' ? 50 : null,
  yearIntroduced: null,
  yearDiscontinued: null,
  yearText: null,
  description: null,
  retailPriceUsd: null,
  retailPriceOriginal: null,
  retailCurrency: null,
  retailPriceAsOfText: null,
  retailSourceUrl: null,
  modelKey: seed.modelKey ?? null,
  lastChecked: UPDATED,
  status: seed.status ?? 'active',
  updatedAt: UPDATED,
  photos: [photo(seed.handle, seed.brand.name)],
})

const atelier = brand('sample-atelier', 'Sample Atelier', 'active', [
  { handle: 'sample-atelier-heritage', name: 'Heritage' },
  { handle: 'sample-atelier-sport', name: 'Sport' },
])
const maison = brand('sample-maison', 'Sample Maison', 'active', [{ handle: 'sample-maison-classic', name: 'Classic' }])
const draftBrand = brand('sample-draft', 'Sample Draft', 'draft', [])

// 30 active references for Sample Atelier: more than one page, so pagination and search can be exercised.
const atelierWatches: SampleWatch[] = Array.from({ length: 30 }, (_, index) => {
  const n = index + 1
  const number = String(n).padStart(3, '0')
  const discontinued = n % 2 === 0
  return watch({
    handle: `sample-atelier-${number}`,
    brand: atelier,
    title: `${n <= 15 ? 'Heritage' : 'Sport'} No. ${n}`,
    reference: `SA-${number}`,
    collectionHandle: n <= 15 ? 'sample-atelier-heritage' : 'sample-atelier-sport',
    audience: (['unisex', 'men', 'ladies'] as const)[n % 3],
    productionStatus: discontinued ? 'discontinued' : 'in_production',
    editionType: discontinued ? 'discontinued' : n % 5 === 0 ? 'limited' : 'regular',
    modelKey: n <= 2 ? 'SA-HERITAGE' : null,
  })
})

export const SAMPLE_BRANDS: SampleBrand[] = [atelier, maison, draftBrand]

export const SAMPLE_WATCHES: SampleWatch[] = [
  ...atelierWatches,
  watch({
    handle: 'sample-atelier-draft',
    brand: atelier,
    title: 'Unpublished draft',
    reference: 'SA-DRAFT',
    collectionHandle: null,
    audience: 'unspecified',
    productionStatus: 'not_confirmed',
    editionType: 'unknown',
    status: 'draft',
  }),
  watch({
    handle: 'sample-maison-001',
    brand: maison,
    title: 'Classic One',
    reference: 'SM-001',
    collectionHandle: 'sample-maison-classic',
    audience: 'men',
    productionStatus: 'in_production',
    editionType: 'regular',
  }),
  watch({
    handle: 'sample-maison-002',
    brand: maison,
    title: 'Classic Two',
    reference: 'SM-002',
    collectionHandle: 'sample-maison-classic',
    audience: 'ladies',
    productionStatus: 'unique_or_commission',
    editionType: 'unique',
  }),
  // Active itself, but its brand is a draft, so no page and no sitemap entry may show it.
  watch({
    handle: 'sample-draft-001',
    brand: draftBrand,
    title: 'Hidden by its brand',
    reference: 'SD-001',
    collectionHandle: null,
    audience: 'unspecified',
    productionStatus: 'not_confirmed',
    editionType: 'unknown',
  }),
]

// B-2.6: one sample watch has a market note and yearly prices, so a watch page on sample data shows the estimate line
// and the value chart. Made-up numbers; example.com sources.
export const SAMPLE_MARKET_NOTES: Record<string, MarketNoteView> = {
  'sample-atelier-001': {
    lowUsd: 31600,
    highUsd: 44000,
    date: '2026-12-02',
    basis: 'dealer_listings',
    sources: ['https://example.com/market/sample-atelier-001'],
    position: 'above',
    scope: 'model',
  },
}
export const SAMPLE_VALUE_HISTORY: Record<string, ValuePoint[]> = {
  'sample-atelier-001': [
    { year: 2021, usd: 21000 },
    { year: 2023, usd: 26500 },
    { year: 2025, usd: 33000 },
  ],
}

export const SAMPLE_REDIRECTS: RedirectRow[] = [
  { kind: 'brand', from: 'sample-atelier-old', to: 'sample-atelier' },
  { kind: 'watch', from: 'sample-atelier-old-001', to: 'sample-atelier-001' },
]
