import { isValidHandle } from './handle'

// B-6.9 (PRD PUB-14): the pure rules of "compare up to three watches". The compare block, the browser selection
// store and the page-data function getCompareWatches all use these, so the limit and the address format live in one
// place. Plain TypeScript (layer rule 1): no Payload, Next.js or React.

/** The most watches compared side by side (contract C7). A fourth is refused. */
export const MAX_COMPARE = 3

/** One chosen watch: its brand handle and its own handle. */
export type ComparePick = { brandHandle: string; handle: string }

/** What adding a watch did: added, was already chosen, refused because three are chosen, or refused as invalid. */
export type AddOutcome = 'added' | 'already' | 'full' | 'invalid'

/** Longest address value read; anything after it is ignored, so a huge address costs nothing. */
export const COMPARE_PARAM_MAX = 400

/** Most picks read from an address before the active ones are chosen (a few spare for drafts and typos). */
export const COMPARE_CANDIDATES_MAX = 5

const isPick = (value: unknown): value is ComparePick =>
  typeof value === 'object' &&
  value !== null &&
  isValidHandle((value as ComparePick).brandHandle) &&
  isValidHandle((value as ComparePick).handle)

const samePick = (a: ComparePick, b: ComparePick) => a.brandHandle === b.brandHandle && a.handle === b.handle

/** Only valid picks, each once, in their first order, at most `max`; copies, never the caller's objects. */
export function cleanPicks(values: unknown, max: number = MAX_COMPARE): ComparePick[] {
  if (!Array.isArray(values)) return []
  const out: ComparePick[] = []
  for (const value of values) {
    if (out.length >= max) break
    if (!isPick(value) || out.some((p) => samePick(p, value))) continue
    out.push({ brandHandle: value.brandHandle, handle: value.handle })
  }
  return out
}

/** Add one watch. A fourth is refused ('full') and the list is returned unchanged. */
export function addPick(list: readonly ComparePick[], pick: unknown): { list: ComparePick[]; outcome: AddOutcome } {
  const current = cleanPicks(list)
  if (!isPick(pick)) return { list: current, outcome: 'invalid' }
  if (current.some((p) => samePick(p, pick))) return { list: current, outcome: 'already' }
  if (current.length >= MAX_COMPARE) return { list: current, outcome: 'full' }
  return { list: [...current, { brandHandle: pick.brandHandle, handle: pick.handle }], outcome: 'added' }
}

export function removePick(list: readonly ComparePick[], pick: ComparePick): ComparePick[] {
  return cleanPicks(list).filter((p) => !samePick(p, pick))
}

export const hasPick = (list: readonly ComparePick[], pick: ComparePick): boolean => list.some((p) => samePick(p, pick))

/**
 * The compare address value ("brand/handle,brand/handle") as picks: valid handles only, each once, at most `max`
 * (by default a few more than three, so getCompareWatches can skip a watch that is no longer active). An array (the
 * same name given twice in an address) is read as its first value.
 */
export function parseComparePicks(value: unknown, max: number = COMPARE_CANDIDATES_MAX): ComparePick[] {
  const text = Array.isArray(value) ? value[0] : value
  if (typeof text !== 'string') return []
  const picks = text
    .slice(0, COMPARE_PARAM_MAX)
    .split(',')
    .map((part) => {
      const [brandHandle, handle, ...rest] = part.trim().split('/')
      return rest.length === 0 ? { brandHandle, handle } : null
    })
  return cleanPicks(picks, max)
}

/** The address value for these picks, the reverse of parseComparePicks. */
export const formatComparePicks = (list: readonly ComparePick[]): string =>
  cleanPicks(list)
    .map((p) => `${p.brandHandle}/${p.handle}`)
    .join(',')

/** Where the compare page lives until Person A's paths.ts has comparePath() (issue "[for A] route: /compare"). */
export const COMPARE_PATH = '/compare'

/**
 * The one rule behind getCompareWatches, shared by the real query and its stand-in (src/server/queries): the picks
 * are cleaned (valid handles, each once, at most COMPARE_CANDIDATES_MAX), then loaded in order until three are
 * found. A pick that loads nothing (draft, archived, hidden by its brand, unknown) is skipped and the next one fills
 * its place. Only as many as are still missing are loaded at a time, in parallel, so three good picks cost three
 * reads. Never more than MAX_COMPARE.
 */
export async function loadCompare<T>(
  picks: readonly ComparePick[],
  load: (brandHandle: string, handle: string) => Promise<T | null>,
): Promise<T[]> {
  const candidates = cleanPicks(picks, COMPARE_CANDIDATES_MAX)
  const found: T[] = []
  let next = 0
  while (found.length < MAX_COMPARE && next < candidates.length) {
    const batch = candidates.slice(next, next + (MAX_COMPARE - found.length))
    next += batch.length
    const loaded = await Promise.all(batch.map((p) => load(p.brandHandle, p.handle)))
    for (const item of loaded) if (item !== null) found.push(item)
  }
  return found
}

/** The compare page address for these picks; with none, the bare compare page. */
export function compareHref(list: readonly ComparePick[], path: string = COMPARE_PATH): string {
  const value = formatComparePicks(list)
  return value ? `${path}?w=${encodeURIComponent(value)}` : path
}
