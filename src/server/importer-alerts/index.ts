// A-5.7: what the daily run registers (contract C7; B-5.7 adds the one import line in src/server/monitoring/checks.ts).
// The database and the files are opened only when a check runs, so importing this has no effect.
import type { Check } from '../monitoring/checks'
import { createImporterChecks, hostUsage, type BlockedLookup, type HostUsage, type ImportRunSummary } from './importers'

export * from './importers'

async function database() {
  const [{ getPayload }, { default: config }] = await Promise.all([import('payload'), import('@payload-config')])
  return getPayload({ config })
}

/** The name of a related record, or its number when the relation was not filled in. */
const named = (value: unknown, field: string): string => {
  if (typeof value === 'object' && value !== null) return String((value as Record<string, unknown>)[field] ?? 'unknown')
  return value == null ? 'unknown' : `number ${value}`
}

async function listRuns(fromIso: string, toIso: string): Promise<ImportRunSummary[]> {
  const inWindow = (field: string) => ({ and: [{ [field]: { greater_than_equal: fromIso } }, { [field]: { less_than: toIso } }] })
  const found = await (await database()).find({
    collection: 'import-runs',
    where: { and: [{ status: { in: ['failed', 'blocked', 'running'] } }, { or: [inWindow('startedAt'), inWindow('finishedAt')] }] },
    depth: 1,
    pagination: false,
  })
  return found.docs.map((run) => ({
    id: run.id,
    status: run.status,
    brand: named(run.brand, 'name'),
    source: named(run.source, 'name'),
    startedAt: run.startedAt ?? null,
    finishedAt: run.finishedAt ?? null,
  }))
}

async function listBlocked(fromIso: string, toIso: string): Promise<BlockedLookup[]> {
  const found = await (await database()).find({
    collection: 'lookup-log',
    where: { and: [{ outcome: { equals: 'blocked' } }, { date: { greater_than_equal: fromIso } }, { date: { less_than: toIso } }] },
    select: { brandHandle: true, reason: true },
    depth: 0,
    pagination: false,
  })
  return found.docs.map((row) => ({ brand: row.brandHandle, reason: row.reason ?? null }))
}

async function readUsage(): Promise<HostUsage[] | null> {
  const paths = (process.env.ZI_IMPORTER_THROTTLE_FILES ?? '').split(',').map((path) => path.trim()).filter(Boolean)
  if (paths.length === 0) return null
  const { readFile } = await import('node:fs/promises')
  const states = await Promise.all(
    paths.map(async (path) => {
      try {
        return await readFile(path, 'utf8')
      } catch (error) {
        // An importer that has not run yet has no state file: nothing has been asked.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '{}'
        throw error
      }
    }),
  )
  const sources = await (await database()).find({ collection: 'sources', depth: 0, pagination: false })
  return hostUsage(states, sources.docs, new Date())
}

export const importerChecks: Check[] = createImporterChecks({ listRuns, readUsage, listBlocked })
