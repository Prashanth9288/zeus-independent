import { APIError, type CollectionBeforeChangeHook, type Validate } from 'payload'

import { checkEstimate } from '../domain/rules/estimate'
import { isWebLink } from '../domain/rules/web-link'

// B-1.5 (R6, D3): a market note is checked as a whole, the stored note with the edit applied, on create and on every
// update; an edit that takes the sources away, or leaves low above high, is refused with the problems found.
export const checkMarketNote: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const note = { ...(originalDoc ?? {}), ...data }
  const problems = checkEstimate({
    lowUsd: note.lowUsd ?? null,
    highUsd: note.highUsd ?? null,
    date: note.date ?? null,
    sources: note.sources,
  })
  // Every entry must be a web link, not only one: the pages show each source as a link (independent check, 16 Dec).
  const sources: unknown[] = Array.isArray(note.sources) ? note.sources : []
  if (sources.some((source) => !isWebLink(source as string))) {
    problems.push('every source link must be a full web address; remove anything else from the list')
  }
  if (problems.length > 0) throw new APIError(problems.join('; '), 400)
  return data
}

// D6, R11: a source must be a web link (https://...), never words. Payload runs this on create and on every edit.
export const sourceLink: Validate<unknown> = (value) =>
  isWebLink(value as string) ? true : 'needs a source link (a full https:// web address)'
