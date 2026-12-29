/**
 * B-1.12: the read-only extract of the loaded rows, for Person A (spot check A-1.15, the 301 list A-3.3, the page tests).
 *
 *   pnpm tsx scripts/extract-loaded-rows.ts                       (goes to data/extract/loaded-rows-<time>/)
 *   pnpm tsx scripts/extract-loaded-rows.ts --out data/extract/<name>
 *
 * Run it with pnpm tsx only. The guide's spelling, `pnpm payload run scripts/extract-loaded-rows.ts`, is refused: Payload
 * 3.95's `run` removes the script's path, --out and the owner-only switch from the arguments before it starts the
 * script, and loads other .env.* files, so the script could not see what was typed.
 *
 * It writes brands.jsonl, watches.jsonl, images.jsonl and market-notes.jsonl, one row a line, with exactly the fields
 * of team/contracts/data-model.md ("Extract of loaded rows"), and sha256.txt with the hash of each file. Nothing else:
 * never users, password hashes, keys or any .env value, and there is no selling price to write (no table has one).
 *
 * It reads DATABASE_URL with SELECTs inside one READ ONLY transaction, on a session that Postgres also holds read-only,
 * and has no --apply. Here it runs only against a database on this computer; the run on the real database is a
 * real-database step (B-1.12, AP-6), done by Person B with the owner present, who then types the owner-only switch of
 * src/lib/source-database.ts. data/ is git-ignored and an existing extract folder is never written into.
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { isLocalDatabase, OWNER_PRESENT_SWITCH, sourceDatabaseProblems } from '../src/lib/source-database'

type Table = 'brands' | 'watches' | 'images' | 'market-notes'
type Line = Record<string, unknown>
export type Extract = Record<Table, Line[]>
export type SqlClient = { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> }
export type Options = { out: string | null; ownerPresent: boolean }

const SPECS = [
  'caseMaterial', 'caseDiameterMm', 'caseDiameterText', 'caseText', 'thicknessMm', 'dialColour', 'strap', 'movement',
  'calibre', 'powerReserveH', 'waterResistanceM', 'complications', 'limitedTo', 'yearIntroduced', 'yearDiscontinued',
  'yearText', 'description',
] as const

/**
 * The one field list (team/contracts/data-model.md, "Extract of loaded rows"). The guide's list, then the watch fields
 * the owner added on 27 Dec 2026 because Person A's merged spot check (A-1.15) and 301 list (A-3.3) read them.
 */
export const EXTRACT_FIELDS: Record<Table, readonly string[]> = {
  brands: ['handle', 'sourceHandle', 'name', 'status', 'shopifyVisibility'],
  watches: [
    'handle', 'sourceHandle', 'brand', 'title', 'reference', 'watchCollection', ...SPECS, 'sourceUrl', 'status',
    'shopifyVisibility', 'holdReasons',
    'subtitle', 'editionType', 'productionStatus', 'audience', 'lastChecked', 'shopifySource', 'retailPriceUsd',
    'retailPriceOriginal', 'retailCurrency', 'retailPriceAsOfText', 'retailSourceUrl',
  ],
  images: ['watch', 'url', 'position', 'alt', 'credit', 'sourceUrl', 'permission'],
  'market-notes': ['watch', 'lowUsd', 'highUsd', 'date', 'basis', 'sources'],
}

export const EXTRACT_FILES: Record<Table, string> = {
  brands: 'brands.jsonl',
  watches: 'watches.jsonl',
  images: 'images.jsonl',
  'market-notes': 'market-notes.jsonl',
}

const NUMBERS = new Set([
  'caseDiameterMm', 'thicknessMm', 'powerReserveH', 'waterResistanceM', 'limitedTo', 'yearIntroduced', 'yearDiscontinued',
  'retailPriceUsd', 'retailPriceOriginal', 'position', 'lowUsd', 'highUsd',
])
const DATES = new Set(['lastChecked', 'date'])
/** Read from the `<table>_texts` rows (Payload's hasMany text), not from a column. */
const LISTS = new Set(['holdReasons', 'sources'])
/** A field read through a join; the rest are the table's own column in snake_case. */
const JOINED: Record<string, string> = { brand: 'b.handle', watchCollection: 'c.name', watch: 'w.handle' }

const column = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)

/** The SELECT list of one table: only the listed fields (and an id where the hasMany rows are joined to it). */
function selectList(table: Table, alias: string, withId: boolean): string {
  const parts = EXTRACT_FIELDS[table]
    .filter((field) => !LISTS.has(field))
    .map((field) => {
      const source = JOINED[field] ?? `${alias}.${column(field)}`
      // Text-like columns (enums too) as text; numbers and dates keep their own type.
      const value = NUMBERS.has(field) || DATES.has(field) ? source : `${source}::text`
      return `${value} AS ${column(field)}`
    })
  return [...(withId ? [`${alias}.id AS row_id`] : []), ...parts].join(', ')
}

/** The only statements the script runs. They name the catalogue tables only (no users, no keys) and never `*`. */
export const SQL = {
  brands: `SELECT ${selectList('brands', 'b', false)} FROM brands b ORDER BY b.handle`,
  watches:
    `SELECT ${selectList('watches', 'w', true)} FROM watches w JOIN brands b ON b.id = w.brand_id ` +
    'LEFT JOIN watch_collections c ON c.id = w.watch_collection_id ORDER BY b.handle, w.handle',
  holds: `SELECT t.parent_id, t.text FROM watches_texts t WHERE t.path = 'holdReasons' ORDER BY t.parent_id, t."order"`,
  images: `SELECT ${selectList('images', 'i', false)} FROM images i JOIN watches w ON w.id = i.watch_id ORDER BY w.handle, i.position, i.id`,
  notes: `SELECT ${selectList('market-notes', 'n', true)} FROM market_notes n JOIN watches w ON w.id = n.watch_id ORDER BY w.handle, n.date, n.id`,
  sources: `SELECT t.parent_id, t.text FROM market_notes_texts t WHERE t.path = 'sources' ORDER BY t.parent_id, t."order"`,
} as const

function value(field: string, raw: unknown): unknown {
  // Empty text is "nothing there", as the contract says: null, the same as a missing value.
  if (raw === null || raw === undefined || raw === '') return null
  if (NUMBERS.has(field)) return Number(raw)
  if (DATES.has(field)) return raw instanceof Date ? raw.toISOString() : String(raw)
  return String(raw)
}

/** One line with exactly the listed fields, in order: a column the query might also return is never copied. */
function line(table: Table, row: Record<string, unknown>, lists: Map<unknown, string[]>): Line {
  return Object.fromEntries(
    EXTRACT_FIELDS[table].map((field) => [field, LISTS.has(field) ? [...(lists.get(row.row_id) ?? [])] : value(field, row[column(field)])]),
  )
}

function grouped(rows: Record<string, unknown>[]): Map<unknown, string[]> {
  const found = new Map<unknown, string[]>()
  for (const row of rows) {
    const list = found.get(row.parent_id) ?? []
    list.push(String(row.text ?? ''))
    found.set(row.parent_id, list)
  }
  return found
}

/** Reads every loaded row inside one READ ONLY transaction (one snapshot for all tables) and always ends it. */
export async function readExtract(client: SqlClient): Promise<Extract> {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const read = async (sql: string) => (await client.query(sql)).rows
    const brands = await read(SQL.brands)
    const watches = await read(SQL.watches)
    const holds = grouped(await read(SQL.holds))
    const images = await read(SQL.images)
    const notes = await read(SQL.notes)
    const sources = grouped(await read(SQL.sources))
    return {
      brands: brands.map((row) => line('brands', row, new Map())),
      watches: watches.map((row) => line('watches', row, holds)),
      images: images.map((row) => line('images', row, new Map())),
      'market-notes': notes.map((row) => line('market-notes', row, sources)),
    }
  } finally {
    // A failed ROLLBACK must not hide the error of the read itself; the session closes right after anyway.
    await client.query('ROLLBACK').catch(() => {})
  }
}

const EXTRACTS = 'data/extract'

/** Where the files go: a new folder directly inside data/extract/ (or `base`) of this folder, never anywhere else. */
export function extractFolder(out: string | null, root: string, now: Date, base = EXTRACTS): string {
  const folder = path.resolve(root, out ?? path.join(base, `loaded-rows-${now.toISOString().replace(/[:.]/g, '-')}`))
  // A : in the name would write a hidden Windows data stream instead of a folder.
  if (path.dirname(folder) !== path.resolve(root, base) || path.basename(folder).includes(':')) {
    throw new Error(`refused: the extract must be a new folder directly inside ${base}/`)
  }
  return folder
}

/** A link or junction at data/ or data/extract/ would send the extract to another folder. */
export function assertNoLink(root: string, base = EXTRACTS): void {
  for (const folder of ['data', base]) {
    if (lstatSync(path.resolve(root, folder)).isSymbolicLink()) throw new Error(`refused: ${folder} is a link to another folder`)
  }
}

/** Writes the four files and sha256.txt into a folder that must not be there yet. Returns the line counts. */
export function writeExtract(folder: string, extract: Extract): Record<Table, number> {
  const tables = Object.keys(EXTRACT_FILES) as Table[]
  writeRows(folder, Object.fromEntries(tables.map((table) => [EXTRACT_FILES[table], extract[table]])))
  return Object.fromEntries(tables.map((table) => [table, extract[table].length])) as Record<Table, number>
}

/**
 * Writes one file of JSON lines for each name, and sha256.txt, into a folder that must not be there yet. Everything is
 * written into `<name>.partial` first and renamed only when complete, so a failure half way leaves no extract behind.
 */
export function writeRows(folder: string, files: Record<string, Line[]>): void {
  const refuse = (name = path.basename(folder)) => new Error(`refused: ${name} is already there; an extract is never overwritten`)
  mkdirSync(path.dirname(folder), { recursive: true })
  const partial = `${folder}.partial`
  try {
    mkdirSync(folder)
    rmdirSync(folder)
    mkdirSync(partial)
  } catch (error) {
    if ((error as { code?: string }).code === 'EEXIST') throw refuse(`${path.basename(folder)} or ${path.basename(partial)}`)
    throw error
  }
  try {
    const hashes: string[] = []
    for (const [file, rows] of Object.entries(files)) {
      const text = rows.map((row) => `${JSON.stringify(row)}\n`).join('')
      // wx: a file that is somehow there already is never overwritten.
      writeFileSync(path.join(partial, file), text, { encoding: 'utf8', flag: 'wx' })
      hashes.push(`${createHash('sha256').update(text, 'utf8').digest('hex')}  ${file}`)
    }
    writeFileSync(path.join(partial, 'sha256.txt'), `${hashes.join('\n')}\n`, { encoding: 'utf8', flag: 'wx' })
    // A folder that appeared meanwhile makes the rename fail (Windows) or is refused here (elsewhere).
    try {
      mkdirSync(folder)
    } catch (error) {
      if ((error as { code?: string }).code === 'EEXIST') throw refuse()
      throw error
    }
    rmdirSync(folder)
    renameSync(partial, folder)
  } catch (error) {
    rmSync(partial, { recursive: true, force: true })
    throw error
  }
}

export function parseOptions(args: readonly string[]): Options {
  const options: Options = { out: null, ownerPresent: false }
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (seen.has(arg)) throw new Error(`refused: ${arg} may be given only once`)
    seen.add(arg)
    if (arg === '--out') {
      const next = args[++i]
      if (!next || next.startsWith('--')) throw new Error('refused: --out needs a folder name after it')
      options.out = next
    } else if (arg === OWNER_PRESENT_SWITCH) {
      options.ownerPresent = true
    } else {
      // Named by position only: an address pasted by mistake as an argument is never printed.
      throw new Error(
        `refused: argument ${i + 1}${arg === '--apply' ? ' (--apply)' : ''} is unknown (only --out <folder under ${EXTRACTS}/>; there is no --apply)`,
      )
    }
  }
  return options
}

const SCRIPT = 'scripts/extract-loaded-rows.ts'
const isScript = (arg: string) => arg.replace(/\\/g, '/').endsWith(SCRIPT)

/** True when this file is the script being run by `pnpm tsx` (argv[1]); never when another tool merely imports it. */
export function runsDirectly(argv: readonly string[]): boolean {
  return argv[1] !== undefined && isScript(argv[1])
}

/** True when Payload's `payload run` started it: Payload's own bin is argv[1] and the script's path is gone. */
export function calledByPayloadRun(argv: readonly string[]): boolean {
  const bin = (argv[1] ?? '').replace(/\\/g, '/')
  return /\/node_modules\/payload\/(bin\.js|dist\/bin\/index\.js)$/.test(bin) && !argv.some(isScript)
}

/** The arguments after the script's own path. */
export function scriptArguments(argv: readonly string[]): string[] {
  const at = argv.findIndex((arg, index) => index > 0 && isScript(arg))
  return at < 0 ? [] : argv.slice(at + 1)
}

/**
 * Reads DATABASE_URL through `read` on a read-only session, for files that go to `out`, a new folder inside `base`.
 * `args` may hold the owner-only switch: without it, only a database on this computer is opened.
 */
export async function readDatabase<T>(
  args: readonly string[],
  out: string | null,
  read: (client: SqlClient) => Promise<T>,
  base = EXTRACTS,
): Promise<{ rows: T; folder: string; local: boolean }> {
  await import('dotenv/config')
  const { dropPostgresClientSettings } = await import('../src/lib/test-database')
  const url = process.env.DATABASE_URL
  // A leftover PG* variable could fill a gap in the address and point it elsewhere.
  dropPostgresClientSettings(process.env)
  const problems = sourceDatabaseProblems(url, args)
  if (problems.length > 0) throw new Error(`refused: ${problems.join('; ')}`)
  const folder = extractFolder(out, process.cwd(), new Date(), base)
  mkdirSync(path.dirname(folder), { recursive: true })
  assertNoLink(process.cwd(), base)
  // Refused before connecting, so the real-database session is not spent on a name that is taken.
  if (existsSync(folder) || existsSync(`${folder}.partial`)) throw new Error(`refused: ${path.basename(folder)} is already there; an extract is never overwritten`)

  const { default: pg } = await import('pg')
  // The whole session is read-only as well, so even a statement added here by mistake could not write.
  const client = new pg.Client({ connectionString: url, options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 10_000 })
  // A dropped connection is reported by its code only: the driver's own message can quote the host.
  client.on('error', (error: Error & { code?: string }) => console.error(`connection lost (${error.code ?? 'error'})`))
  await client.connect()
  try {
    return { rows: await read(client), folder, local: isLocalDatabase(url!) }
  } finally {
    await client.end()
  }
}

async function main(): Promise<void> {
  const args = scriptArguments(process.argv)
  const { rows: extract, folder, local } = await readDatabase(args, parseOptions(args).out, readExtract)
  const counts = writeExtract(folder, extract)
  const active = extract.watches.filter((row) => row.status === 'active').length + extract.brands.filter((row) => row.status === 'active').length
  console.log(
    `Extract of the loaded rows (${local ? 'local database' : 'real database, owner present (AP-6)'}): ` +
      `brands ${counts.brands}, watches ${counts.watches}, photos ${counts.images}, estimates ${counts['market-notes']}; ` +
      `active records ${active}. Nothing was written to the database.`,
  )
  console.log(`Folder: ${path.relative(process.cwd(), folder)} (with sha256.txt)`)
}

/** Runs a script to its end, and prints our own refusals only: a driver message can quote the host name. */
export function runMain(run: () => Promise<void>): void {
  run().then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      const message = error instanceof Error && error.message.startsWith('refused:') ? error.message : `failed (${(error as { code?: string }).code ?? 'error'})`
      console.error(message)
      process.exit(1)
    },
  )
}

if (calledByPayloadRun(process.argv)) {
  // Refused at once, before anything is read: Payload has already dropped --out and the owner-only switch.
  console.error('refused: run this with pnpm tsx scripts/extract-loaded-rows.ts (payload run drops its arguments)')
  process.exit(1)
} else if (runsDirectly(process.argv)) runMain(main)
