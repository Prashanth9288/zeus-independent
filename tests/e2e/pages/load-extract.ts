/**
 * A-2.12: puts Person B's extract of the loaded rows into YOUR OWN TEST DATABASE and activates it there, so the pages
 * have something to show. It never writes anywhere else: the settings and the live database must pass the same checks as
 * the integration tests (scripts/e2e-guard.ts) before anything is opened.
 *
 *   pnpm tsx tests/e2e/pages/load-extract.ts --dir <extract folder>
 *
 * The folder holds brands.jsonl, watches.jsonl, images.jsonl and market-notes.jsonl, one row a line, with the field
 * names of team/contracts/data-model.md (the shape described in team/contracts/importers.md). `pnpm test:int` erases the
 * database, so run this again after it.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import checkLiveTestDatabase, { e2eSetupProblems } from '../../../scripts/e2e-guard'

type Row = Record<string, unknown>
export type Extract = { brands: Row[]; watches: Row[]; images: Row[]; notes: Row[] }
type Id = number | string
// Written as methods, so a test's narrower stand-in fits.
type Payload = {
  find(query: Record<string, unknown>): Promise<{ docs: unknown[] }>
  create(query: Record<string, unknown>): Promise<unknown>
}
export type Activate = (payload: never, brandId: Id, user: never) => Promise<unknown>
export type LoadReport = { brands: number; watches: number; photos: number; notes: number; activated: number; problems: string[] }

const FILES = { brands: 'brands', watches: 'watches', images: 'images', notes: 'market-notes' } as const
// Set by the database or by activation, or replaced by this script's own links.
const OWN_FIELDS = ['id', 'createdAt', 'updatedAt', 'status', 'everActive', 'brand', 'watch', 'watchCollection']

export function readExtract(folder: string): Extract {
  const read = (name: string): Row[] => {
    let text: string
    try {
      text = readFileSync(join(folder, `${name}.jsonl`), 'utf8')
    } catch {
      throw new Error(`${name}.jsonl cannot be read in ${folder}`)
    }
    return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as Row)
  }
  return { brands: read(FILES.brands), watches: read(FILES.watches), images: read(FILES.images), notes: read(FILES.notes) }
}

const fields = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([k, v]) => !OWN_FIELDS.includes(k) && v !== null))
const slug = (name: string) =>
  name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
const reason = (error: unknown) => (error instanceof Error ? error.message.slice(0, 200) : 'refused')

export async function loadExtract(payload: Payload, extract: Extract, owner: { id: Id; role: string }, activate: Activate): Promise<LoadReport> {
  const report: LoadReport = { brands: 0, watches: 0, photos: 0, notes: 0, activated: 0, problems: [] }
  const all = { depth: 0, limit: 1, overrideAccess: true }
  const found = async (collection: string, where: Record<string, unknown>) =>
    (await payload.find({ collection, where, ...all })).docs[0] as { id: Id } | undefined
  const create = async (collection: string, data: Row) =>
    (await payload.create({ collection, data, depth: 0, overrideAccess: true })) as { id: Id }
  /** A save rule may refuse one record: it is reported and the rest go on. */
  const attempt = async <T>(what: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work()
    } catch (error) {
      report.problems.push(`${what}: ${reason(error)}`)
      return undefined
    }
  }

  const brands = new Map<string, { id: Id; sourceHandle: string }>()
  for (const row of extract.brands) {
    const handle = String(row.handle)
    let doc = await found('brands', { handle: { equals: handle } })
    if (!doc) {
      doc = await attempt(`brand ${handle}`, () => create('brands', { name: handle, ...fields(row) }))
      if (doc) report.brands += 1
    }
    if (doc) brands.set(handle, { id: doc.id, sourceHandle: String(row.sourceHandle ?? handle) })
  }

  const watches = new Map<string, { id: Id; brand: Id; made: boolean }>()
  for (const row of extract.watches) {
    const handle = String(row.handle)
    const brand = brands.get(String(row.brand))
    if (!brand) {
      report.problems.push(`watch ${handle}: the extract holds no brand ${String(row.brand)}`)
      continue
    }
    const existing = await found('watches', { handle: { equals: handle } })
    if (existing) {
      watches.set(handle, { id: existing.id, brand: brand.id, made: false })
      continue
    }
    const name = typeof row.watchCollection === 'string' ? row.watchCollection.trim() : ''
    let collection: { id: Id } | undefined
    if (name) {
      const key = `${brand.sourceHandle}-${slug(name)}`
      collection =
        (await found('watch-collections', { handle: { equals: key } })) ??
        (await attempt(`collection ${key}`, () => create('watch-collections', { brand: brand.id, name, handle: key })))
    }
    const doc = await attempt(`watch ${handle}`, () =>
      create('watches', { ...fields(row), brand: brand.id, ...(collection ? { watchCollection: collection.id } : {}) }),
    )
    if (!doc) continue
    report.watches += 1
    watches.set(handle, { id: doc.id, brand: brand.id, made: true })
  }

  // Photos and notes only for watches made in this run, so a second run adds nothing.
  for (const row of extract.images) {
    const watch = watches.get(String(row.watch))
    if (!watch?.made) continue
    const made = await attempt(`photo of ${String(row.watch)}`, () => create('images', { ...fields(row), watch: watch.id, brand: watch.brand }))
    if (made) report.photos += 1
  }
  for (const row of extract.notes) {
    const watch = watches.get(String(row.watch))
    if (!watch?.made) continue
    const made = await attempt(`estimate of ${String(row.watch)}`, () => create('market-notes', { ...fields(row), watch: watch.id }))
    if (made) report.notes += 1
  }

  for (const [handle, brand] of brands) {
    const result = (await attempt(`activating ${handle}`, () => activate(payload as never, brand.id, owner as never))) as
      | { ok: boolean; reason?: string; activated?: unknown[]; refused?: { id: Id; message: string }[] }
      | undefined
    if (!result) continue
    if (!result.ok) report.problems.push(`activating ${handle}: ${result.reason}`)
    report.activated += result.activated?.length ?? 0
    for (const entry of result.refused ?? []) report.problems.push(`activating watch ${entry.id}: ${entry.message}`)
  }
  return report
}

export type CommandDeps = {
  open: (database: string) => Promise<Payload>
  checkLive: () => Promise<void>
  log: (line: string) => void
}

export async function loadExtractCommand(argv: string[], env: Record<string, string | undefined>, deps: CommandDeps): Promise<number> {
  if (argv.length !== 2 || argv[0] !== '--dir') {
    deps.log('usage: load-extract.ts --dir <extract folder>')
    return 1
  }
  const problems = e2eSetupProblems(env)
  if (problems.length) {
    deps.log(`Refused: ${problems.join('; ')}`)
    return 1
  }
  try {
    await deps.checkLive()
    const extract = readExtract(argv[1]!)
    const payload = await deps.open(env.DATABASE_URL_TEST!)
    const existing = await payload.find({ collection: 'users', where: { role: { equals: 'owner' } }, limit: 1, depth: 0, overrideAccess: true })
    const owner = (existing.docs[0] ??
      (await payload.create({
        collection: 'users',
        data: { email: 'owner-loader@example.test', password: randomBytes(24).toString('hex'), role: 'owner' },
        overrideAccess: true,
      }))) as { id: Id; role: string }
    const { activateBrand } = await import('../../../src/server/activation/activate-brand')
    const report = await loadExtract(payload, extract, owner, activateBrand as never)
    deps.log(`brands ${report.brands}, watches ${report.watches}, photos ${report.photos}, estimates ${report.notes}, activated ${report.activated}`)
    for (const problem of report.problems) deps.log(`  ${problem}`)
    return 0
  } catch (error) {
    deps.log(`Stopped: ${reason(error)}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void (async () => {
    await import('dotenv/config')
    const code = await loadExtractCommand(process.argv.slice(2), process.env, {
      checkLive: checkLiveTestDatabase,
      open: async (database) => {
        process.env.DATABASE_URL = database
        delete process.env.ZI_DB_PUSH
        const [{ getPayload }, { default: config }] = await Promise.all([import('payload'), import('../../../src/payload.config')])
        return getPayload({ config }) as never
      },
      log: (line) => console.log(line),
    })
    process.exit(code)
  })()
}
