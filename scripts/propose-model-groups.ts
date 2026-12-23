/**
 * B-2.13 (PRD PUB-6): propose model groups and write them to a report. It never writes to the database.
 *
 *   pnpm tsx scripts/propose-model-groups.ts                 (report goes to data/reports/model-groups-<time>.md)
 *   pnpm tsx scripts/propose-model-groups.ts --out data/reports/my-name.md
 *
 * It reads DATABASE_URL with one SELECT inside a READ ONLY transaction, on a session that Postgres also holds read-only.
 * There is no --apply: a person approves each group by setting its proposed key as modelKey in the admin. Here it runs
 * only against a database on this computer; the run on the real database is a real-database step (AP-6, after B-1.12),
 * done by Person B with the owner present, who then types the owner-only switch of src/lib/source-database.ts.
 * The report lists watch handles, references and statuses only; data/ is git-ignored and an existing report is never
 * overwritten.
 */
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { isLocalDatabase, OWNER_PRESENT_SWITCH, sourceDatabaseProblems } from '../src/lib/source-database'
import { proposeModelGroups, readWatchRows, renderReport, type SqlClient } from '../src/server/migration/model-groups'

export type Options = { out: string | null; ownerPresent: boolean }

const REPORTS = 'data/reports'

export function parseOptions(args: readonly string[]): Options {
  const options: Options = { out: null, ownerPresent: false }
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (seen.has(arg)) throw new Error(`refused: ${arg} may be given only once`)
    seen.add(arg)
    if (arg === '--out') {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error('refused: --out needs a file name after it')
      options.out = value
    } else if (arg === OWNER_PRESENT_SWITCH) {
      options.ownerPresent = true
    } else {
      // Named by position only: an address pasted by mistake as an argument is never printed.
      throw new Error(
        `refused: argument ${i + 1}${arg === '--apply' ? ' (--apply)' : ''} is unknown (only --out <file under ${REPORTS}/>; there is no --apply)`,
      )
    }
  }
  return options
}

/** Where the report goes: a new .md file inside data/reports/ of this folder, never anywhere else. */
export function reportPath(out: string | null, root: string, now: Date): string {
  const reports = path.resolve(root, REPORTS)
  const file = path.resolve(root, out ?? path.join(REPORTS, `model-groups-${now.toISOString().replace(/[:.]/g, '-')}.md`))
  // A : in the name would write a hidden Windows data stream instead of a report file.
  if (path.dirname(file) !== reports || path.extname(file) !== '.md' || path.basename(file).includes(':')) {
    throw new Error(`refused: the report must be a .md file directly inside ${REPORTS}/`)
  }
  return file
}

/** A link or junction at data/ or data/reports/ would send the report to another folder. */
export function assertNoLink(root: string): void {
  for (const folder of ['data', REPORTS]) {
    if (lstatSync(path.resolve(root, folder)).isSymbolicLink()) throw new Error(`refused: ${folder} is a link to another folder`)
  }
}

export async function proposeToFile(client: SqlClient, file: string, meta: { generatedAt: string; database: string }) {
  const proposal = proposeModelGroups(await readWatchRows(client))
  mkdirSync(path.dirname(file), { recursive: true })
  // wx: an earlier report is never overwritten.
  writeFileSync(file, renderReport(proposal, meta), { encoding: 'utf8', flag: 'wx' })
  return proposal
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const options = parseOptions(args)
  await import('dotenv/config')
  const { dropPostgresClientSettings } = await import('../src/lib/test-database')
  const url = process.env.DATABASE_URL
  // A leftover PG* variable could fill a gap in the address and point it elsewhere.
  dropPostgresClientSettings(process.env)
  const problems = sourceDatabaseProblems(url, args)
  if (problems.length > 0) throw new Error(`refused: ${problems.join('; ')}`)
  const now = new Date()
  const file = reportPath(options.out, process.cwd(), now)
  mkdirSync(path.dirname(file), { recursive: true })
  assertNoLink(process.cwd())

  const { default: pg } = await import('pg')
  // The whole session is read-only as well, so even a statement added here by mistake could not write.
  const client = new pg.Client({ connectionString: url, options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 10_000 })
  // A dropped connection is reported by its code only: the driver's own message can quote the host.
  client.on('error', (error: Error & { code?: string }) => console.error(`connection lost (${error.code ?? 'error'})`))
  await client.connect()
  try {
    const { counts } = await proposeToFile(client, file, {
      generatedAt: now.toISOString(),
      database: isLocalDatabase(url!) ? 'local' : 'real (owner present, AP-6)',
    })
    console.log(
      `Read ${counts.watches} watches: ${counts.groups} proposed groups (${counts.grouped} watches, ${counts.needsAttention} need a look, ` +
        `${counts.alreadyApproved} already approved), ${counts.unresolved} unresolved. Nothing was written to the database.`,
    )
    console.log(`Report: ${path.relative(process.cwd(), file)}`)
  } finally {
    await client.end()
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/propose-model-groups.ts')
if (runDirectly) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      // The code or our own message only: a driver message can quote the host name.
      const message = error instanceof Error && error.message.startsWith('refused:') ? error.message : `failed (${(error as { code?: string }).code ?? 'error'})`
      console.error(message)
      process.exit(1)
    },
  )
}
