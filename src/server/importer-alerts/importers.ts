import type { Alert, Check } from '../monitoring/checks'

// A-5.7 (P5-16): the importer checks of the daily run (contract C7). A check only returns what it found;
// Person B's sendAlert() sends it. Nothing here opens a database or a file: the readers are passed in.

export type ImportRunSummary = {
  id: number | string
  status: string
  brand: string
  source: string
  startedAt: string | null
  finishedAt: string | null
}
/** A market lookup that met a human check (outcome `blocked` in lookup-log, B-5.2). */
export type BlockedLookup = { brand: string; reason: string | null }
export type HostUsage = { host: string; used: number; limit: number }

const DAY_MS = 24 * 60 * 60 * 1000
/** The polite fetcher's daily limit for a site nothing else is set for (importers/zi_importers/common/throttle.py). */
export const DEFAULT_DAILY_LIMIT = 500
export const QUOTA_WARNING_SHARE = 0.8

const midnight = (when: Date): Date => new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()))

/** Yesterday, a whole UTC day, as the other daily checks do: each thing is told of once. */
const yesterdayOf = (now: () => Date = () => new Date()): { from: Date; to: Date } => {
  const to = midnight(now())
  return { from: new Date(to.getTime() - DAY_MS), to }
}

const WORDS = {
  failed: { severity: 'critical', happened: 'failed', next: 'See result.json in the run folder on the computer that ran it.' },
  blocked: { severity: 'warning', happened: 'was blocked', next: 'The brand needs data from the owner; the block is never worked round.' },
  running: { severity: 'critical', happened: 'never finished', next: 'The program stopped half way; run the importer again.' },
} as const

export function importRunCheck(deps: {
  /** The runs that started or finished from `fromIso` (included) to `toIso` (excluded). */
  listRuns(fromIso: string, toIso: string): Promise<ImportRunSummary[]>
  now?: () => Date
}): Check {
  return {
    name: 'importer-runs',
    async run(): Promise<Alert[]> {
      const { from, to } = yesterdayOf(deps.now)
      const yesterday = (iso: string | null): boolean => {
        const at = iso === null ? NaN : Date.parse(iso)
        return at >= from.getTime() && at < to.getTime()
      }
      const runs = await deps.listRuns(from.toISOString(), to.toISOString())
      return runs.flatMap((run): Alert[] => {
        const status = run.status
        if (status !== 'failed' && status !== 'blocked' && status !== 'running') return []
        if (!yesterday(status === 'running' ? run.startedAt : run.finishedAt)) return []
        const { severity, happened, next } = WORDS[status]
        return [
          {
            check: 'importer-runs',
            severity,
            title: `An importer run ${happened}: ${run.brand}`,
            detail: `Import run ${run.id} of ${run.brand} from ${run.source} ${happened} (${from.toISOString().slice(0, 10)}, UTC). ${next}`,
          },
        ]
      })
    },
  }
}

export function importerQuotaCheck(deps: {
  /** Today's requests per site, or null when no state file is named. */
  readUsage(): Promise<HostUsage[] | null>
  now?: () => Date
}): Check {
  return {
    name: 'importer-quota',
    async run(): Promise<Alert[]> {
      const usage = await deps.readUsage()
      if (usage === null) {
        return [
          {
            check: 'importer-quota',
            severity: 'warning',
            title: "The importers' daily quota cannot be seen",
            detail: "Set ZI_IMPORTER_THROTTLE_FILES to the importers' throttle.json files on this computer, separated by commas.",
          },
        ]
      }
      return usage
        .filter(({ used, limit }) => used >= limit * QUOTA_WARNING_SHARE)
        .map(({ host, used, limit }) => ({
          check: 'importer-quota',
          severity: 'warning',
          title: `Importer quota ${used >= limit ? 'used up' : 'nearly used'}: ${host}`,
          detail: `${used} of ${limit} requests to ${host} allowed in a day have been made.`,
        }))
    },
  }
}

export function marketBlockCheck(deps: {
  /** The market lookups of the days from `fromIso` (included) to `toIso` (excluded) that a human check stopped. */
  listBlocked(fromIso: string, toIso: string): Promise<BlockedLookup[]>
  now?: () => Date
}): Check {
  return {
    name: 'importer-market',
    async run(): Promise<Alert[]> {
      const { from, to } = yesterdayOf(deps.now)
      const stops = await deps.listBlocked(from.toISOString(), to.toISOString())
      return stops.map(({ brand, reason }) => ({
        check: 'importer-market',
        severity: 'warning',
        title: 'The market lookups were stopped by a human check',
        detail: `They stopped at a watch of ${brand} (${from.toISOString().slice(0, 10)}, UTC): ${reason ?? 'no reason given'}. The rest of that day was not looked up; the check is never worked round.`,
      }))
    },
  }
}

type ListedSource = { url?: string | null; dailyLimit?: number | null }

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/** Requests per site from the fetcher's state files. Yesterday's counts still matter to a run made early in the day. */
export function hostUsage(states: string[], sources: ListedSource[], now: Date): HostUsage[] {
  const today = midnight(now).getTime()
  const wanted = new Set([today, today - DAY_MS].map((at) => new Date(at).toISOString().slice(0, 10)))
  const used = new Map<string, number>()
  const given = new Map<string, number>()
  for (const text of states) {
    let state: { day?: unknown; counts?: unknown; limits?: unknown }
    try {
      state = JSON.parse(text) as typeof state
    } catch {
      throw new Error('A throttle state file cannot be read.')
    }
    if (typeof state.day !== 'string' || !wanted.has(state.day)) continue
    for (const [host, count] of Object.entries(state.counts ?? {})) {
      if (typeof count === 'number') used.set(host, (used.get(host) ?? 0) + count)
    }
    for (const [host, limit] of Object.entries(state.limits ?? {})) {
      if (typeof limit === 'number') given.set(host, Math.min(limit, given.get(host) ?? limit))
    }
  }
  return [...used].map(([host, count]) => {
    const limits = sources.flatMap((s) => (s.url && s.dailyLimit && hostOf(s.url) === host ? [s.dailyLimit] : []))
    return { host, used: count, limit: Math.min(...limits, given.get(host) ?? (limits.length ? Infinity : DEFAULT_DAILY_LIMIT)) }
  })
}

export function createImporterChecks(deps: {
  listRuns(fromIso: string, toIso: string): Promise<ImportRunSummary[]>
  readUsage(): Promise<HostUsage[] | null>
  listBlocked(fromIso: string, toIso: string): Promise<BlockedLookup[]>
  now?: () => Date
}): Check[] {
  return [importRunCheck(deps), importerQuotaCheck(deps), marketBlockCheck(deps)]
}
