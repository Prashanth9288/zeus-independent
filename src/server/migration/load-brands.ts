import { commitTransaction, createLocalReq, initTransaction, killTransaction, type Payload } from 'payload'

import { SHOPIFY_SOURCE_OPTIONS, SHOPIFY_VISIBILITY_OPTIONS } from '../../collections/Brands'
import { isBlockedBrand } from '../../domain/rules/brand-policy'
import { isValidHandle } from '../../domain/rules/handle'
import { isWebLink } from '../../domain/rules/web-link'
import type { Brand, Fact, User } from '../../payload-types'

/**
 * A-1.12 (guide slice 13.1): loads the brands of brands.jsonl. A missing brand is created as a draft with its facts. A
 * brand that is already there is never changed, except that an empty sourceHandle, shopifyVisibility or shopifySource
 * is filled in where the access rules let the importer (never on a brand that has been active); what they do not is
 * listed for the owner. No status, badge, percentage or other owner-only value is ever taken from the file. The tier is
 * sent only with a new brand (issue 96): from then on it is the owner's.
 * The keys read are listed in team/contracts/shopify-copy.md section 7.
 */

// The plain text fields a new brand takes from its line. Nothing outside this list, the handles, the name and the two
// Shopify fields reaches the database, whatever else a line holds.
const TEXT_FIELDS = [
  'country',
  'origin',
  'founded',
  'founders',
  'ownership',
  'tier',
  'story',
  'whyCollectible',
  'productionNote',
  'website',
  'instagramHandle',
  'inStoreCollectionId',
  'dataSourceNote',
  'seoTitle',
  'seoDescription',
] as const

export type BrandFact = { statement: string; sourceUrl: string }
export type BrandLine = {
  handle: string
  name: string
  sourceHandle?: string
  shopifyVisibility?: (typeof SHOPIFY_VISIBILITY_OPTIONS)[number]
  shopifySource?: (typeof SHOPIFY_SOURCE_OPTIONS)[number]
  facts?: BrandFact[]
} & Partial<Record<(typeof TEXT_FIELDS)[number], string>>

export type ParsedBrands = {
  brands: BrandLine[]
  rejected: { line: number; reason: string }[]
  droppedFacts: { line: number; handle: string; reason: string }[]
}

export type Note = { handle: string; reason: string }
export type LoadReport = {
  applied: boolean
  /** Brands created (or, in a dry run, that would be). */
  create: string[]
  /** Brands already there whose empty import fields were (or would be) filled. */
  fill: { handle: string; fields: string[] }[]
  skip: Note[]
  /** Brands with an empty import field that the importer may not fill: the owner does it by hand. */
  forOwner: Note[]
  failed: Note[]
  /** Facts created with the new brands (or that would be). */
  facts: number
}

export type LoaderUser = User & { collection: 'users' }
export type LoadOptions = { user: LoaderUser; apply: boolean }

type Line = Record<string, unknown>

const isLine = (value: unknown): value is Line => typeof value === 'object' && value !== null && !Array.isArray(value)

function readText(record: Line, key: string): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} must be text`)
  return value.trim() || undefined
}

function readChoice<T extends string>(record: Line, key: string, options: readonly T[]): T | undefined {
  const value = readText(record, key)
  if (value === undefined) return undefined
  if (!(options as readonly string[]).includes(value)) throw new Error(`${key} must be one of ${options.join(', ')}`)
  return value as T
}

function readFacts(record: Line, drop: (reason: string) => void): BrandFact[] {
  const list = record.facts ?? []
  if (!Array.isArray(list)) throw new Error('facts must be a list')
  return list.flatMap((fact: unknown) => {
    const statement = isLine(fact) && typeof fact.statement === 'string' ? fact.statement.trim() : ''
    const sourceUrl = isLine(fact) && typeof fact.sourceUrl === 'string' ? fact.sourceUrl.trim() : ''
    if (!statement) return drop('a fact with no statement'), []
    // D6: no link, no value.
    if (!isWebLink(sourceUrl)) return drop('a fact with no web link to its source'), []
    return [{ statement, sourceUrl }]
  })
}

function readLine(raw: string, drop: (handle: string, reason: string) => void): BrandLine {
  let record: unknown
  try {
    record = JSON.parse(raw)
  } catch {
    throw new Error('not valid JSON')
  }
  if (!isLine(record)) throw new Error('not one JSON object')

  const handle = readText(record, 'handle')
  if (!isValidHandle(handle)) throw new Error('handle is missing or not a valid handle')
  const name = readText(record, 'name')
  if (!name) throw new Error('name is missing')

  const brand: BrandLine = { handle, name, facts: [] }
  const sourceHandle = readText(record, 'sourceHandle')
  if (sourceHandle) brand.sourceHandle = sourceHandle
  const visibility = readChoice(record, 'shopifyVisibility', SHOPIFY_VISIBILITY_OPTIONS)
  if (visibility) brand.shopifyVisibility = visibility
  const source = readChoice(record, 'shopifySource', SHOPIFY_SOURCE_OPTIONS)
  if (source) brand.shopifySource = source
  for (const key of TEXT_FIELDS) {
    const value = readText(record, key)
    if (value) brand[key] = value
  }
  brand.facts = readFacts(record, (reason) => drop(handle, reason))
  return brand
}

/** Reads brands.jsonl: one JSON object per line. A line that cannot be loaded safely is listed, never guessed at. */
export function parseBrandsFile(text: string): ParsedBrands {
  const result: ParsedBrands = { brands: [], rejected: [], droppedFacts: [] }
  const handles = new Set<string>()
  const shopifyHandles = new Set<string>()
  text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .forEach((raw, index) => {
      if (raw.trim() === '') return
      const line = index + 1
      try {
        const brand = readLine(raw, (handle, reason) => result.droppedFacts.push({ line, handle, reason }))
        const shopifyHandle = brand.sourceHandle ?? brand.handle
        if (handles.has(brand.handle) || shopifyHandles.has(shopifyHandle)) {
          throw new Error('an earlier line already has this handle')
        }
        handles.add(brand.handle)
        shopifyHandles.add(shopifyHandle)
        result.brands.push(brand)
      } catch (error) {
        result.rejected.push({ line, reason: (error as Error).message })
      }
    })
  return result
}

async function findBrand(payload: Payload, field: 'handle' | 'sourceHandle', value: string, user: LoaderUser): Promise<Brand | undefined> {
  const found = await payload.find({
    collection: 'brands',
    where: { [field]: { equals: value } },
    limit: 1,
    depth: 0,
    user,
    overrideAccess: false,
  })
  return found.docs[0]
}

// The brand and its facts are saved together or not at all: a brand left without its facts would count as "already
// there" on the next run, and the facts would be lost for good.
async function createBrand(payload: Payload, line: BrandLine, sourceHandle: string, user: LoaderUser): Promise<void> {
  const data: Record<string, unknown> = { handle: line.handle, sourceHandle, name: line.name, status: 'draft' }
  for (const key of [...TEXT_FIELDS, 'shopifyVisibility', 'shopifySource'] as const) {
    if (line[key] !== undefined) data[key] = line[key]
  }
  const req = await createLocalReq({ user }, payload)
  await initTransaction(req)
  try {
    const made = await payload.create({ collection: 'brands', data: data as unknown as Brand, depth: 0, req, user, overrideAccess: false })
    for (const fact of line.facts ?? []) {
      const factData = { brand: made.id, statement: fact.statement, sourceUrl: fact.sourceUrl, verified: false }
      await payload.create({ collection: 'facts', data: factData as unknown as Fact, depth: 0, req, user, overrideAccess: false })
    }
    await commitTransaction(req)
  } catch (error) {
    await killTransaction(req)
    throw error
  }
}

async function loadOne(payload: Payload, line: BrandLine, { user, apply }: LoadOptions, report: LoadReport): Promise<void> {
  const sourceHandle = line.sourceHandle ?? line.handle
  const skip = (reason: string) => report.skip.push({ handle: line.handle, reason })
  if (isBlockedBrand(line.handle) || isBlockedBrand(sourceHandle)) {
    skip('this brand is excluded: it is never imported')
    return
  }

  // By the Shopify handle first, so a brand renamed here is still found; by handle for one a person made by hand.
  const existing =
    (await findBrand(payload, 'sourceHandle', sourceHandle, user)) ?? (await findBrand(payload, 'handle', line.handle, user))

  if (!existing) {
    if (apply) await createBrand(payload, line, sourceHandle, user)
    report.create.push(line.handle)
    report.facts += line.facts?.length ?? 0
    return
  }
  if (existing.sourceHandle && existing.sourceHandle !== sourceHandle) {
    skip('the handle belongs to another record with a different Shopify handle')
    return
  }

  const empty: Partial<Pick<Brand, 'sourceHandle' | 'shopifyVisibility' | 'shopifySource'>> = {}
  if (!existing.sourceHandle) empty.sourceHandle = sourceHandle
  if (line.shopifyVisibility && !existing.shopifyVisibility) empty.shopifyVisibility = line.shopifyVisibility
  if (line.shopifySource && !existing.shopifySource) empty.shopifySource = line.shopifySource
  const fields = Object.keys(empty) as (keyof typeof empty)[]
  if (fields.length === 0) {
    skip('already there')
    return
  }

  // The access rule (importerFills, B-1.6) drops a value the importer may not set, without an error. These two cases are
  // known before writing, so a dry run promises only what applying will do; the whole brand then waits for the owner.
  const forOwner = (reason: string) => report.forOwner.push({ handle: line.handle, reason })
  if (existing.everActive) {
    forOwner(`it has been active, so only the owner fills ${fields.join(', ')}`)
    return
  }
  if (empty.sourceHandle && empty.sourceHandle !== existing.handle) {
    forOwner(`Shopify calls it "${empty.sourceHandle}", not "${existing.handle}": the owner checks it is the same brand`)
    return
  }
  if (!apply) {
    report.fill.push({ handle: line.handle, fields })
    return
  }

  await payload.update({ collection: 'brands', id: existing.id, data: empty, depth: 0, user, overrideAccess: false })
  // Read it back: a value saved by someone else since the brand was read above is kept by the rule, silently.
  const saved = await payload.findByID({ collection: 'brands', id: existing.id, depth: 0, user, overrideAccess: false })
  const filled = fields.filter((field) => saved[field] === empty[field])
  const kept = fields.filter((field) => !filled.includes(field))
  if (filled.length > 0) report.fill.push({ handle: line.handle, fields: filled })
  if (kept.length > 0) forOwner(`${kept.join(', ')} not filled: the save rules kept what was there`)
}

/** Loads the brands, or with `apply` false only says what loading them would do and writes nothing. */
export async function loadBrands(payload: Payload, lines: readonly BrandLine[], options: LoadOptions): Promise<LoadReport> {
  const report: LoadReport = { applied: options.apply, create: [], fill: [], skip: [], forOwner: [], failed: [], facts: 0 }
  for (const line of lines) {
    try {
      await loadOne(payload, line, options, report)
    } catch (error) {
      report.failed.push({ handle: line.handle, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return report
}

/** The account the audit log names for what the loader writes: the one "system" (importer) user. */
export async function findImporterAccount(payload: Payload): Promise<LoaderUser> {
  const found = await payload.find({ collection: 'users', where: { role: { equals: 'system' } }, limit: 2, depth: 0 })
  if (found.docs.length !== 1) {
    throw new Error(`refused: the loader needs exactly one "system" (importer) user to sign its work; found ${found.totalDocs}`)
  }
  return { ...found.docs[0], collection: 'users' }
}
