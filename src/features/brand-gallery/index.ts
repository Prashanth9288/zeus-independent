// Contract C15 and A-2.4: the brand page and the one "under retail" rule. Person B's watch page imports
// underRetailLine from here; its name and two parameters never change.
export { BrandGallery } from './BrandGallery'
export { BrandViewTracker } from './BrandViewTracker'
export { photoSources } from './photo'
export { brandHref, readBrandQuery } from './query'
export { underRetailLine, type UnderRetailBrand, type UnderRetailWatch } from './under-retail'
export { ZxRedirect, zxHandle } from './zx-redirect'
