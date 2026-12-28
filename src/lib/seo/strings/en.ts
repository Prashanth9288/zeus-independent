// A-6.8: the English words of the head of the hub, a brand page and the compare page. The owner approved the hub's and the
// brand's on 26 December 2026 (AP-17, issue 97). The compare page's sentence (issue 102) is ours, in the same words.
export const en = {
  hubTitle: 'Independent watch brands',
  hubDescription: 'Browse independent watch brands and their references. Ask Zeus Kicks about any piece you like.',
  compareTitle: 'Compare watches',
  compareDescription: 'Compare up to three watches side by side. Ask Zeus Kicks about any piece you like.',
  brandTitle: (name: string) => `${name} watches`,
  brandDescription: (name: string, country: string | null, count: number) =>
    `${name}${country ? ` (${country})` : ''}: ${count} watch ${count === 1 ? 'reference' : 'references'} ` +
    'on Zeus Independent. Ask Zeus Kicks about any piece.',
  titlePage: (page: number) => `: Page ${page}`,
  descriptionPage: (page: number) => ` Page ${page}.`,
}
