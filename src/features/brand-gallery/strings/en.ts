// A-6.8: every English word of the brand page that is ours. Brand names, stories, titles, references and collection
// names are data; the Sell button, the photo credit and the Instagram block are Person B's (B-6.11).
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export const en = {
  references: (n: number) => count(n, 'reference'),
  collections: (n: number) => count(n, 'collection'),
  noWatches: 'No watches are listed for this brand yet.',
  searchAll: 'Search all references',
  search: 'Search',
  collectionsLabel: 'Collections',
  allCollections: 'All',
  filtersLabel: 'Filters',
  ladies: 'Ladies',
  men: 'Men',
  inProduction: 'In production',
  discontinued: 'Discontinued',
  noSuchPage: (page: number) => `There is no page ${page}.`,
  firstPage: 'Go to the first page',
  noMatch: 'No watch matches.',
  showAll: 'Show all watches',
  pagesLabel: 'Pages',
  first: 'First',
  previous: 'Previous',
  pageOf: (page: number, pages: number) => `Page ${page} of ${pages}`,
  next: 'Next',
  last: 'Last',
  sellLabel: 'Sell or trade',
  noPhoto: 'No photo yet.',
  reference: (reference: string) => `Ref. ${reference}`,
  underRetail: 'Under retail',
  // PROPOSED wording: the approved legal wording is Person B's (B-2.8, B-6.11) and the owner's to agree.
  legalNote: 'Brand and model names belong to their owners. Ask us to confirm any detail before you decide.',
  languages: 'Language',
}
