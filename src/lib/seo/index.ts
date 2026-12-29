// A-2.5: the search-engine builders every public page calls. A page's route file reads the data through
// src/server/queries, then calls one head builder (for generateMetadata) and one JSON-LD builder (for a script tag).
export { buildRobots, buildSitemap } from './crawl'
export { NOINDEX, brandHead, compareHead, hubHead, indexingOn, watchHead, type PageHead } from './head'
export { brandJsonLd, hubJsonLd, serializeJsonLd, watchJsonLd, type JsonLd } from './json-ld'
export { brandPath, hubPath, watchPath } from './paths'
export { SITE_NAME, readPublicBase, type HeadOptions } from './site'
