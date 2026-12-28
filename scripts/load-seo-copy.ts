/**
 * B-2.11 (PUB-12): puts each brand's own search title and description on the brand, from a file in ops/seo-copy/.
 *
 *   pnpm tsx scripts/load-seo-copy.ts --file ops/seo-copy/<file>.csv            (dry run: says what it would do, writes nothing)
 *   pnpm tsx scripts/load-seo-copy.ts --file ops/seo-copy/<file>.csv --apply    (writes the two search fields)
 *
 * The file format is in ops/seo-copy/README.md. The whole file is refused if any line breaks a rule, so nothing is
 * half-loaded. The rules: a lowercase handle given once; a title that fits before " | Zeus Independent" (Person A's
 * page head, src/lib/seo/copy.ts, cuts anything longer); a description of 70 to 155 characters; no price and no
 * currency (prices stay blank until the owner approves them); no two titles and no two descriptions the same. Against
 * the database: an active brand takes only lines the owner marked owner_approved = yes; words that repeat eight words in
 * a row from the brand's stored story, whyCollectible or productionNote are refused (hard stop 8: the words are ours);
 * words another brand already has, or will have, are refused. It is all or nothing: one refused line or unknown handle
 * and nothing is written, and the saves run in one transaction. Only seoTitle and seoDescription are sent; the brand's
 * own save hooks still run (enforce-brand-rules.ts), as on any brand save in the admin.
 *
 * It runs only against a database on this computer. The real database (AP-6, after B-1.12) needs the owner present and
 * the owner-only switch from src/lib/source-database.ts, typed by a person; nothing in this repository passes it.
 */

import { readFile } from 'node:fs/promises'

import { isValidHandle } from '@/domain/rules/handle'
import { SITE_NAME } from '@/lib/seo/site'
import { tidy } from '@/lib/seo/text'
import { OWNER_PRESENT_SWITCH, sourceDatabaseProblems } from '@/lib/source-database'

/** The one header line every copy file starts with. */
export const HEADER = 'handle,seo_title,seo_description,owner_approved'

/** Person A's page title is at most 60 characters and ends with " | Zeus Independent": our words get the rest. */
export const TITLE_MAX = 60 - ` | ${SITE_NAME}`.length
export const TITLE_MIN = 15
export const DESCRIPTION_MIN = 70
export const DESCRIPTION_MAX = 155

/** How many words in a row, taken from the brand's stored text, make a line "copied". */
const COPIED_RUN = 8
const STORED_TEXT = ['story', 'whyCollectible', 'productionNote'] as const

// Any currency sign (\p{Sc}: $ € £ ₹ ¥ ₩ and their full-width forms), a currency code or word even when a number follows
// it at once ("INR50000", "Rs1500"), a price word, an amount written with thousands groups ("12,000", "2,50,000"), or
// a discount ("40%", "under retail"): the badge for a price under retail is the owner's alone (AP-7). A bare number is
// allowed, because references are numbers.
const PRICE_OR_CURRENCY = new RegExp(
  [
    '\\p{Sc}',
    '\\b(?:INR|USD|EUR|GBP|AED|CHF|SGD|HKD|JPY|AUD|CAD|SAR|QAR|CNY|RMB|Rs|MRP)(?![\\p{L}])',
    '\\b(?:rupees?|dollars?|euros?|pounds? sterling|yen|yuan|dirhams?|francs?|lakhs?|crores?|prices?|priced|pricing|costs?|costing|discount(?:s|ed)?|cheap(?:er|est)?|bargains?)\\b',
    '\\d{1,3}(?:,\\d{2,3})+',
    '%',
    '\\bper ?cent\\b',
    '\\b(?:under|below|less than|off) (?:the )?retail\\b',
  ].join('|'),
  'iu',
)
// Invisible marks (zero-width spaces, direction overrides) and control characters: they would show nothing, or beat the
// duplicate and copy checks. Tabs and line breaks are left to the white-space tidy.
const INVISIBLE = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u

export type SeoRow = { line: number; handle: string; seoTitle: string; seoDescription: string; ownerApproved: boolean }
export type ParsedSeoCopy = { rows: SeoRow[]; problems: string[] }

export type SeoBrand = {
  id: number | string
  handle: string
  name: string
  status: string
  seoTitle: string | null
  seoDescription: string | null
  story: string | null
  whyCollectible: string | null
  productionNote: string | null
}
export type SeoFields = { seoTitle: string; seoDescription: string }
export type SeoStore = {
  listBrands: () => Promise<SeoBrand[]>
  update: (id: number | string, data: SeoFields) => Promise<unknown>
  /** Runs every save as one: if work throws, none of them stays. */
  transaction?: <T>(work: () => Promise<T>) => Promise<T>
}
export type SeoReport = {
  applied: boolean
  set: { handle: string; seoTitle: string; seoDescription: string }[]
  unchanged: string[]
  refused: { handle: string; reason: string }[]
  failed: { handle: string; reason: string }[]
  unknown: string[]
  missing: string[]
}

type CsvRecord = { line: number; fields: string[] }

function readRecords(text: string): CsvRecord[] {
  const records: CsvRecord[] = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  let line = 1
  let start = 1
  const source = text.replace(/^\uFEFF/, '')
  const endRecord = () => {
    fields.push(field)
    if (!(fields.length === 1 && fields[0].trim() === '')) records.push({ line: start, fields })
    fields = []
    field = ''
  }
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"'
        i++
      } else if (char === '"') {
        quoted = false
      } else {
        if (char === '\n' || (char === '\r' && source[i + 1] !== '\n')) line++
        field += char
      }
    } else if (char === '"' && field === '') {
      quoted = true
    } else if (char === ',') {
      fields.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++
      endRecord()
      line++
      start = line
    } else {
      field += char
    }
  }
  if (quoted) throw new Error(`a quote opened on line ${start} is never closed`)
  if (field !== '' || fields.length > 0) endRecord()
  return records
}

/** The fields of each line of a comma-separated file (quotes, doubled quotes and Windows line ends understood). */
export function parseCsv(text: string): string[][] {
  return readRecords(text).map((record) => record.fields)
}

const sameKey = (text: string) => tidy(text).toLowerCase()

/** Reads a copy file and lists every rule a line breaks. The rows are only usable when there are no problems. */
export function parseSeoCopy(text: string): ParsedSeoCopy {
  let records: CsvRecord[]
  try {
    records = readRecords(text)
  } catch (error) {
    return { rows: [], problems: [`the file is not readable: ${error instanceof Error ? error.message : String(error)}`] }
  }
  const [head, ...body] = records
  if (!head || head.fields.map((f) => f.trim()).join(',') !== HEADER) {
    return { rows: [], problems: [`the first line must be the header ${HEADER}`] }
  }

  const rows: SeoRow[] = []
  const problems: string[] = []
  const handles = new Map<string, number>()
  const titles = new Map<string, number>()
  const descriptions = new Map<string, number>()
  for (const { line, fields } of body) {
    if (fields.length !== 4) {
      problems.push(`line ${line}: 4 fields expected (${HEADER}), found ${fields.length}`)
      continue
    }
    const [handle, seoTitle, seoDescription, approval] = fields.map(tidy)
    const says = (problem: string) => problems.push(`line ${line}: ${problem}`)

    if (fields.some((field) => INVISIBLE.test(field))) says('a field holds an invisible or control character; type it again as plain text')
    if (!isValidHandle(handle)) says(`the handle ${JSON.stringify(handle)} is not a brand handle (lowercase letters, digits, - and _)`)
    if (seoTitle.length < TITLE_MIN) says(`the title has ${seoTitle.length} characters; it needs at least ${TITLE_MIN}`)
    if (seoTitle.length > TITLE_MAX) says(`the title has ${seoTitle.length} characters; at most ${TITLE_MAX} fit before " | ${SITE_NAME}"`)
    if (seoDescription.length < DESCRIPTION_MIN) says(`the description has ${seoDescription.length} characters; it needs at least ${DESCRIPTION_MIN}`)
    if (seoDescription.length > DESCRIPTION_MAX) says(`the description has ${seoDescription.length} characters; it may have at most ${DESCRIPTION_MAX}`)
    if (PRICE_OR_CURRENCY.test(`${seoTitle} ${seoDescription}`)) {
      says('the words name a price or a currency, an amount or a discount (prices stay blank until the owner approves them)')
    }
    const approvalWord = approval.toLowerCase()
    if (approvalWord !== '' && approvalWord !== 'yes') says(`owner_approved must be empty or yes, not ${JSON.stringify(approval)}`)

    const firstHandle = handles.get(handle)
    if (firstHandle !== undefined) says(`the handle ${handle} is given twice (first on line ${firstHandle})`)
    else handles.set(handle, line)
    const firstTitle = titles.get(sameKey(seoTitle))
    if (firstTitle !== undefined) says(`the title is the same as line ${firstTitle}`)
    else titles.set(sameKey(seoTitle), line)
    const firstDescription = descriptions.get(sameKey(seoDescription))
    if (firstDescription !== undefined) says(`the description is the same as line ${firstDescription}`)
    else descriptions.set(sameKey(seoDescription), line)

    rows.push({ line, handle, seoTitle, seoDescription, ownerApproved: approvalWord === 'yes' })
  }
  if (body.length === 0) problems.push('the file has no lines after the header')
  return { rows, problems }
}

// Curly and straight apostrophes count as the same, as Word and Excel swap one for the other.
const words = (text: string): string[] =>
  text.toLowerCase().replace(/[\u2018\u2019\u02BC]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? []

function runs(text: string): Set<string> {
  const list = words(text)
  const found = new Set<string>()
  for (let i = 0; i + COPIED_RUN <= list.length; i++) found.add(list.slice(i, i + COPIED_RUN).join(' '))
  return found
}

/** The stored field a line repeats eight words in a row from, if any. */
function copiedFrom(brand: SeoBrand, row: SeoRow): string | undefined {
  const ours = [...runs(row.seoTitle), ...runs(row.seoDescription)]
  return STORED_TEXT.find((field) => {
    const stored = brand[field]
    if (!stored) return false
    const theirs = runs(stored)
    return ours.some((run) => theirs.has(run))
  })
}

/**
 * Compares each line with the database and, with apply, writes the two search fields of the brands it may change. It is
 * all or nothing: when any line is refused or names a handle the database does not have, nothing is written, and every
 * save runs in one transaction when the store offers one, so a failed save undoes the others.
 */
export async function loadSeoCopy(store: SeoStore, rows: readonly SeoRow[], options: { apply: boolean }): Promise<SeoReport> {
  const report: SeoReport = { applied: false, set: [], unchanged: [], refused: [], failed: [], unknown: [], missing: [] }
  const brands = await store.listBrands()
  const byHandle = new Map(brands.map((brand) => [brand.handle, brand]))
  const inFile = new Set(rows.map((row) => row.handle))

  // First pass: the rules of each line on its own.
  const candidates: { row: SeoRow; brand: SeoBrand }[] = []
  for (const row of rows) {
    const brand = byHandle.get(row.handle)
    if (!brand) {
      report.unknown.push(row.handle)
      continue
    }
    if (brand.seoTitle === row.seoTitle && brand.seoDescription === row.seoDescription) {
      report.unchanged.push(row.handle)
      continue
    }
    const copied = copiedFrom(brand, row)
    if (copied) {
      report.refused.push({ handle: row.handle, reason: `the words repeat eight words in a row from the brand's stored ${copied}: write them afresh` })
      continue
    }
    if (brand.status === 'active' && !row.ownerApproved) {
      report.refused.push({ handle: row.handle, reason: 'the brand is active (on the live site): its words need owner_approved = yes first' })
      continue
    }
    candidates.push({ row, brand })
  }

  // Second pass: no two brands may end with the same words. A brand that will not be written keeps what it has, so its
  // stored words count; a line refused here keeps its brand's words too, so the check runs again until nothing changes.
  let writing = candidates
  for (;;) {
    const written = new Set(writing.map((c) => c.row.handle))
    const titles = new Map<string, string>()
    const descriptions = new Map<string, string>()
    for (const brand of brands) {
      if (written.has(brand.handle)) continue
      if (brand.seoTitle) titles.set(sameKey(brand.seoTitle), brand.handle)
      if (brand.seoDescription) descriptions.set(sameKey(brand.seoDescription), brand.handle)
    }
    const clash = (c: { row: SeoRow }) => {
      const title = titles.get(sameKey(c.row.seoTitle))
      if (title) return `the title is the same as ${title}'s`
      const description = descriptions.get(sameKey(c.row.seoDescription))
      return description ? `the description is the same as ${description}'s` : undefined
    }
    const refusedNow = writing.filter((c) => clash(c))
    if (refusedNow.length === 0) break
    for (const c of refusedNow) report.refused.push({ handle: c.row.handle, reason: clash(c) as string })
    writing = writing.filter((c) => !refusedNow.includes(c))
  }
  // Refusals in file order.
  const order = new Map(rows.map((row, i) => [row.handle, i]))
  report.refused.sort((a, b) => (order.get(a.handle) ?? 0) - (order.get(b.handle) ?? 0))
  report.missing = brands.filter((brand) => !inFile.has(brand.handle)).map((brand) => brand.handle)

  const planned = writing.map(({ row }) => ({ handle: row.handle, seoTitle: row.seoTitle, seoDescription: row.seoDescription }))
  const blocked = report.refused.length > 0 || report.unknown.length > 0
  if (!options.apply || blocked) {
    if (!blocked) report.set = planned
    return report
  }

  const saveAll = async () => {
    for (const { row, brand } of writing) {
      try {
        await store.update(brand.id, { seoTitle: row.seoTitle, seoDescription: row.seoDescription })
      } catch (error) {
        report.failed.push({ handle: row.handle, reason: error instanceof Error ? error.message : String(error) })
        throw error
      }
    }
  }
  try {
    await (store.transaction ? store.transaction(saveAll) : saveAll())
  } catch {
    return report
  }
  report.applied = true
  report.set = planned
  return report
}

/** What the person at the screen reads before saying OK to --apply. */
export function reportLines(report: SeoReport): string[] {
  const { applied } = report
  const refusedLines = report.refused.length + report.unknown.length
  const first = applied
    ? 'Applied.'
    : report.failed.length > 0
      ? 'Nothing was written: a save failed, so every save was undone.'
      : refusedLines > 0
        ? `Nothing was written: ${refusedLines} line${refusedLines === 1 ? '' : 's'} refused or unknown. Fix them and run it again.`
        : 'Dry run: nothing was written. Add --apply to write.'
  const lines = [first]
  const section = (title: string, entries: string[]) => {
    lines.push(`${title}: ${entries.length}`)
    for (const entry of entries) lines.push(`  ${entry}`)
  }
  section(applied ? 'Brands given their search words' : 'Brands that would get their search words', report.set.map((e) => `${e.handle}: ${e.seoTitle}`))
  section('Brands that already have these words', report.unchanged)
  section('Lines refused', report.refused.map((e) => `${e.handle}: ${e.reason}`))
  section('Brands that failed', report.failed.map((e) => `${e.handle}: ${e.reason}`))
  section('Handles not in the database', report.unknown)
  section('Brands without a line', report.missing)
  return lines
}

export type Options = { file: string; apply: boolean }

export function parseLoadOptions(args: readonly string[]): Options {
  const options: Options = { file: '', apply: false }
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (seen.has(arg)) throw new Error(`refused: ${arg} may be given only once`)
    seen.add(arg)
    if (arg === '--file') {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error('refused: --file needs the path of the copy file after it')
      options.file = value
    } else if (arg === '--apply') {
      options.apply = true
    } else if (arg === OWNER_PRESENT_SWITCH) {
      // Read by sourceDatabaseProblems from the command line; typed by a person with the owner present (AP-6).
    } else {
      throw new Error(`refused: unknown argument ${JSON.stringify(arg)} (only --file and --apply)`)
    }
  }
  if (!options.file) throw new Error('refused: give the copy file with --file')
  return options
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  const options = parseLoadOptions(argv)
  const parsed = parseSeoCopy(await readFile(options.file, 'utf8'))
  if (parsed.problems.length > 0) {
    console.error(['The file was refused; nothing was read from or written to the database.', ...parsed.problems.map((p) => `  ${p}`)].join('\n'))
    return 1
  }
  await import('dotenv/config')
  const refused = sourceDatabaseProblems(process.env.DATABASE_URL, argv)
  if (refused.length > 0) {
    console.error(`refused: ${refused.join('; ')}`)
    return 1
  }
  const { commitTransaction, createLocalReq, getPayload, initTransaction, killTransaction } = await import('payload')
  const { default: config } = await import('../src/payload.config')
  const { findImporterAccount } = await import('../src/server/migration/load-brands')
  const payload = await getPayload({ config })
  const user = await findImporterAccount(payload)
  // One request for every save, so they share one database transaction.
  const req = await createLocalReq({ user }, payload)
  const store: SeoStore = {
    async listBrands() {
      const found = await payload.find({ collection: 'brands', pagination: false, depth: 0, user, overrideAccess: false })
      return found.docs.map((doc) => ({
        id: doc.id,
        handle: doc.handle,
        name: doc.name,
        status: doc.status,
        seoTitle: doc.seoTitle ?? null,
        seoDescription: doc.seoDescription ?? null,
        story: doc.story ?? null,
        whyCollectible: doc.whyCollectible ?? null,
        productionNote: doc.productionNote ?? null,
      }))
    },
    async update(id, data) {
      const saved = await payload.update({ collection: 'brands', id, data, depth: 0, req, user, overrideAccess: false })
      if (saved.seoTitle !== data.seoTitle || saved.seoDescription !== data.seoDescription) {
        throw new Error('the save rules kept other words')
      }
    },
    async transaction(work) {
      await initTransaction(req)
      try {
        const result = await work()
        await commitTransaction(req)
        return result
      } catch (error) {
        await killTransaction(req)
        throw error
      }
    },
  }
  const report = await loadSeoCopy(store, parsed.rows, { apply: options.apply })
  console.log(reportLines(report).join('\n'))
  return report.refused.length + report.failed.length + report.unknown.length > 0 ? 1 : 0
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/load-seo-copy.ts')
if (runDirectly) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    },
  )
}
