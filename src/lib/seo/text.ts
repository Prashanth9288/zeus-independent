// A-2.5: small text helpers for titles and descriptions. Search engines cut a title at about 60 characters and a
// description at about 160, so the builders cut first, at a word, and say so with an ellipsis.

export const ELLIPSIS = String.fromCharCode(0x2026) // the one-character ellipsis

/** Collapses runs of white space (including line breaks) to one space and trims the ends. */
export const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * The text itself if it fits in max characters, otherwise its start, cut at the last whole word that leaves room for an
 * ellipsis (a word is only kept whole if that keeps at least half of the room, so one long word is cut inside itself).
 * Punctuation left dangling at the cut is dropped, so the result never reads "word ,..." or "word" followed by a space and an ellipsis.
 */
export function clip(text: string, max: number): string {
  const clean = tidy(text)
  if (clean.length <= max) return clean
  const room = Math.max(0, max - ELLIPSIS.length)
  const head = clean.slice(0, room)
  const lastSpace = head.lastIndexOf(' ')
  const cut = lastSpace >= room / 2 ? head.slice(0, lastSpace) : head
  return cut.replace(/[\s,;:.\-]+$/, '') + ELLIPSIS
}

/** True when a text is missing or only white space. */
export const isBlank = (text: string | null | undefined): boolean => text === null || text === undefined || tidy(text) === ''
