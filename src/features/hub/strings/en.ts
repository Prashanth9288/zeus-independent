// A-6.8: every English word of the hub. Brand names, countries and tiers are data and are not translated.
export const en = {
  heading: 'Independent watch brands',
  none: 'No brands are listed yet.',
  search: 'Search by name',
  tier: 'Tier',
  allTiers: 'All tiers',
  country: 'Country',
  allCountries: 'All countries',
  show: 'Show',
  shown: (shown: number, total: number) => `${shown} of ${total} brands`,
  noMatch: 'No brand matches.',
  showAll: 'Show all brands',
  references: (count: number) => `${count} ${count === 1 ? 'reference' : 'references'}`,
  languages: 'Language',
}
