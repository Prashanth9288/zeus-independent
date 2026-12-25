// A-6.8: the English words of the hub's and a brand page's head. Proposed wording (the owner's come with AP-17).
export const en = {
  hubTitle: 'Independent watch brands',
  hubDescription: 'Browse independent watch brands and their references. Ask Zeus Kicks about any piece you like.',
  brandTitle: (name: string) => `${name} watches`,
  brandDescription: (name: string, country: string | null, count: number) =>
    `${name}${country ? ` (${country})` : ''}: ${count} watch ${count === 1 ? 'reference' : 'references'} ` +
    'on Zeus Independent. Ask Zeus Kicks about any piece.',
  titlePage: (page: number) => `: Page ${page}`,
  descriptionPage: (page: number) => ` Page ${page}.`,
}
