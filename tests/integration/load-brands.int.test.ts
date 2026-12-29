import config from '@payload-config'
import { getPayload, type Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User } from '@/payload-types'
import { findImporterAccount, loadBrands, parseBrandsFile, type BrandLine, type LoadReport } from '@/server/migration/load-brands'

import { parseLoadOptions, reportLines } from '../../scripts/load-brands'

// A-1.12 (guide slice 13.1): the brand loader against the real tables, save rules (B-1.6) and audit log (B-1.7) on the
// test database. The tests run in order and share records. Made-up brands and test values only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
let owner: Actor
let system: Actor

const actor = async (role: 'owner' | 'system'): Promise<Actor> => {
  const made = await payload.create({ collection: 'users', data: { email: `${role}-a112@example.test`, password: PASSWORD, role } })
  return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
}

const brandBy = async (field: 'handle' | 'sourceHandle', value: string): Promise<Brand | undefined> =>
  (await payload.find({ collection: 'brands', where: { [field]: { equals: value } }, depth: 0, limit: 1 })).docs[0]
const factsOf = async (brandId: number) => (await payload.find({ collection: 'facts', where: { brand: { equals: brandId } }, depth: 0 })).docs
const counts = async () => ({
  brands: (await payload.count({ collection: 'brands' })).totalDocs,
  facts: (await payload.count({ collection: 'facts' })).totalDocs,
  audit: (await payload.count({ collection: 'audit-events' })).totalDocs,
})

const north: BrandLine = {
  handle: 'a112-north',
  name: 'A112 North',
  country: 'Switzerland',
  website: 'https://example.com/north',
  shopifyVisibility: 'live',
  shopifySource: 'metaobject',
  facts: [
    { statement: 'Made-up fact one', sourceUrl: 'https://example.com/one' },
    { statement: 'Made-up fact two', sourceUrl: 'https://example.com/two' },
  ],
}
const south: BrandLine = { handle: 'a112-south', name: 'A112 South', shopifyVisibility: 'hidden', shopifySource: 'theme_file' }

beforeAll(async () => {
  owner = await actor('owner')
  system = await actor('system')
})

describe('loading brands', () => {
  it('writes nothing without apply, and says what it would do', async () => {
    const before = await counts()
    const report = await loadBrands(payload, [north, south], { user: system, apply: false })
    expect(report).toMatchObject({ applied: false, create: ['a112-north', 'a112-south'], fill: [], skip: [], failed: [], facts: 2 })
    expect(await counts()).toEqual(before)
  })

  it('creates the missing brands as drafts with their unverified facts, and no badge whatever the input says', async () => {
    const pushy = {
      ...north,
      status: 'active',
      underRetail: true,
      underRetailEvidence: { verified: true, retailerName: 'Made up', url: 'https://example.com/r' },
      percentClaim: { verified: true },
      tier: 'Atelier',
      adsExcluded: false,
      excluded: false,
    } as BrandLine
    const report = await loadBrands(payload, [pushy, south], { user: system, apply: true })
    expect(report).toMatchObject({ applied: true, create: ['a112-north', 'a112-south'], failed: [], facts: 2 })

    const made = (await brandBy('handle', 'a112-north'))!
    expect(made).toMatchObject({
      sourceHandle: 'a112-north',
      name: 'A112 North',
      country: 'Switzerland',
      website: 'https://example.com/north',
      status: 'draft',
      underRetail: false,
      adsExcluded: true,
      shopifyVisibility: 'live',
      shopifySource: 'metaobject',
    })
    // Issue 96: the store's tier comes over with a new brand; from then on it is the owner's.
    expect(made.tier).toBe('Atelier')
    expect(made.underRetailEvidence?.verified ?? false).toBe(false)
    expect(made.underRetailEvidence?.retailerName ?? null).toBeNull()

    const facts = await factsOf(made.id)
    expect(facts.map((fact) => fact.statement).sort()).toEqual(['Made-up fact one', 'Made-up fact two'])
    expect(facts.every((fact) => fact.verified !== true)).toBe(true)
  })

  it('records each creation in the audit log under the importer account', async () => {
    const made = (await brandBy('handle', 'a112-south'))!
    const rows = (
      await payload.find({ collection: 'audit-events', where: { entity: { equals: 'brands' }, entityId: { equals: String(made.id) } } })
    ).docs
    expect(rows.map((row) => [row.action, row.userEmail])).toEqual([['create', 'system-a112@example.test']])
  })

  it('creates and changes nothing when run again', async () => {
    const before = await counts()
    const stamp = (await brandBy('handle', 'a112-north'))!.updatedAt
    const report = await loadBrands(payload, [north, south], { user: system, apply: true })
    expect(report).toMatchObject({ create: [], fill: [], failed: [], facts: 0 })
    expect(report.skip).toEqual([
      { handle: 'a112-north', reason: 'already there' },
      { handle: 'a112-south', reason: 'already there' },
    ])
    expect(await counts()).toEqual(before)
    expect((await brandBy('handle', 'a112-north'))!.updatedAt).toBe(stamp)
  })

  it('does not load a renamed brand twice: it is found by its Shopify handle', async () => {
    const made = (await brandBy('handle', 'a112-south'))!
    await payload.update({ collection: 'brands', id: made.id, data: { handle: 'a112-south-renamed' }, user: owner, overrideAccess: false })
    const before = await counts()
    const report = await loadBrands(payload, [south], { user: system, apply: true })
    expect(report).toMatchObject({ create: [], failed: [] })
    expect((await counts()).brands).toBe(before.brands)
    expect(await brandBy('handle', 'a112-south')).toBeUndefined()
  })

  it('fills only the empty import fields of a brand made by hand, and changes nothing else', async () => {
    const hand = await payload.create({ collection: 'brands', data: { handle: 'a112-hand', name: 'Typed by a person' } as Brand })
    const line: BrandLine = {
      handle: 'a112-hand',
      name: 'Name in Shopify',
      country: 'Japan',
      shopifyVisibility: 'hidden',
      shopifySource: 'theme_file',
      tier: 'Atelier',
      facts: [{ statement: 'Not added to an existing brand', sourceUrl: 'https://example.com/f' }],
    }
    const report = await loadBrands(payload, [line], { user: system, apply: true })
    expect(report.fill).toEqual([{ handle: 'a112-hand', fields: ['sourceHandle', 'shopifyVisibility', 'shopifySource'] }])
    const after = (await payload.findByID({ collection: 'brands', id: hand.id, depth: 0 })) as Brand
    expect(after).toMatchObject({ sourceHandle: 'a112-hand', shopifyVisibility: 'hidden', shopifySource: 'theme_file', name: 'Typed by a person' })
    expect(after.country ?? null).toBeNull()
    expect(after.tier ?? null).toBeNull()
    expect(await factsOf(hand.id)).toEqual([])
  })

  it('never sends the tier of a brand that is already there, changed or cleared', async () => {
    const made = (await brandBy('handle', 'a112-north'))!
    for (const tier of ['Collector maison', null]) {
      await payload.update({ collection: 'brands', id: made.id, data: { tier }, user: owner, overrideAccess: false })
      const report = await loadBrands(payload, [{ ...north, tier: 'Atelier' }], { user: system, apply: true })
      expect(report).toMatchObject({ create: [], fill: [], forOwner: [], failed: [] })
      expect((await brandBy('handle', 'a112-north'))!.tier ?? null).toBe(tier)
    }
  })

  it('never overwrites a value an existing brand already has', async () => {
    const report = await loadBrands(payload, [{ ...north, name: 'Another name', shopifyVisibility: 'hidden', shopifySource: 'theme_file' }], {
      user: system,
      apply: true,
    })
    expect(report).toMatchObject({ create: [], fill: [] })
    expect(await brandBy('handle', 'a112-north')).toMatchObject({ name: 'A112 North', shopifyVisibility: 'live', shopifySource: 'metaobject' })
  })

  it('in a dry run, says what it would fill on a hand-made brand and changes nothing', async () => {
    const hand = await payload.create({ collection: 'brands', data: { handle: 'a112-dry', name: 'Typed by a person' } as Brand })
    const before = await counts()
    const line: BrandLine = { handle: 'a112-dry', name: 'x', shopifyVisibility: 'live', shopifySource: 'metaobject' }
    const report = await loadBrands(payload, [line], { user: system, apply: false })
    expect(report).toMatchObject({ applied: false, create: [], forOwner: [], failed: [] })
    expect(report.fill).toEqual([{ handle: 'a112-dry', fields: ['sourceHandle', 'shopifyVisibility', 'shopifySource'] }])
    const after = (await brandBy('handle', 'a112-dry'))!
    expect([after.sourceHandle ?? null, after.shopifyVisibility ?? null, after.shopifySource ?? null]).toEqual([null, null, null])
    expect(after.updatedAt).toBe(hand.updatedAt)
    expect(await counts()).toEqual(before)
  })

  it('leaves a brand that has been live to the owner, in a dry run and when applying', async () => {
    const hand = await payload.create({ collection: 'brands', data: { handle: 'a112-lived', name: 'Was live', status: 'active' } as Brand })
    await payload.update({ collection: 'brands', id: hand.id, data: { status: 'draft' } })
    const before = await counts()
    for (const apply of [false, true]) {
      const report = await loadBrands(payload, [{ handle: 'a112-lived', name: 'x', shopifyVisibility: 'live' }], { user: system, apply })
      expect(report).toMatchObject({ create: [], fill: [], failed: [] })
      expect(report.forOwner).toEqual([{ handle: 'a112-lived', reason: expect.stringMatching(/has been active.*sourceHandle, shopifyVisibility/) }])
    }
    expect(await counts()).toEqual(before)
    const after = (await brandBy('handle', 'a112-lived'))!
    expect([after.sourceHandle ?? null, after.shopifyVisibility ?? null]).toEqual([null, null])
  })

  it('leaves a hand-made brand to the owner when Shopify calls it something else', async () => {
    await payload.create({ collection: 'brands', data: { handle: 'a112-differs', name: 'Hand made' } as Brand })
    const line: BrandLine = { handle: 'a112-differs', name: 'x', sourceHandle: 'a112-shop-name', shopifySource: 'theme_file' }
    const before = await counts()
    for (const apply of [false, true]) {
      const report = await loadBrands(payload, [line], { user: system, apply })
      expect(report).toMatchObject({ create: [], fill: [], failed: [] })
      expect(report.forOwner).toEqual([{ handle: 'a112-differs', reason: expect.stringMatching(/a112-shop-name/) }])
    }
    expect(await counts()).toEqual(before)
    const after = (await brandBy('handle', 'a112-differs'))!
    expect([after.sourceHandle ?? null, after.shopifySource ?? null]).toEqual([null, null])
  })

  it('keeps what the owner typed while it was working, and reports only what it really filled', async () => {
    const hand = await payload.create({ collection: 'brands', data: { handle: 'a112-race', name: 'Race' } as Brand })
    // The owner saves a visibility after the loader has read the brand and before it writes.
    const ownerFirst = new Proxy(payload, {
      get(target, key) {
        if (key !== 'update') return Reflect.get(target, key)
        return async (args: Parameters<Payload['update']>[0]) => {
          await target.update({ collection: 'brands', id: hand.id, data: { shopifyVisibility: 'live' } })
          return target.update(args)
        }
      },
    })
    const line: BrandLine = { handle: 'a112-race', name: 'x', shopifyVisibility: 'hidden', shopifySource: 'theme_file' }
    const report = await loadBrands(ownerFirst, [line], { user: system, apply: true })
    expect(await brandBy('handle', 'a112-race')).toMatchObject({ sourceHandle: 'a112-race', shopifyVisibility: 'live', shopifySource: 'theme_file' })
    expect(report.fill).toEqual([{ handle: 'a112-race', fields: ['sourceHandle', 'shopifySource'] }])
    expect(report.forOwner).toEqual([{ handle: 'a112-race', reason: expect.stringMatching(/shopifyVisibility/) }])
  })

  it('skips an excluded brand, and a handle that belongs to another record', async () => {
    const before = await counts()
    const report = await loadBrands(
      payload,
      [
        { handle: 'graham', name: 'Graham' },
        { handle: 'rolex', name: 'Rolex' },
        { handle: 'a112-north', sourceHandle: 'a112-other', name: 'A different record' },
      ],
      { user: system, apply: true },
    )
    expect(report).toMatchObject({ create: [], fill: [], failed: [] })
    expect(report.skip.map((entry) => entry.handle)).toEqual(['graham', 'rolex', 'a112-north'])
    expect(report.skip[0].reason).toMatch(/excluded/)
    expect(report.skip[2].reason).toMatch(/another record/)
    expect(await counts()).toEqual(before)
  })

  it('leaves no brand behind when one of its facts cannot be saved, and goes on with the next', async () => {
    const refusingFacts = new Proxy(payload, {
      get(target, key) {
        if (key !== 'create') return Reflect.get(target, key)
        return (args: Parameters<Payload['create']>[0]) =>
          args.collection === 'facts' ? Promise.reject(new Error('the fact was refused')) : target.create(args)
      },
    })
    const lines: BrandLine[] = [
      { handle: 'a112-half', name: 'A112 Half', facts: [{ statement: 'x', sourceUrl: 'https://example.com/x' }] },
      { handle: 'a112-after', name: 'A112 After' },
    ]
    const report = await loadBrands(refusingFacts, lines, { user: system, apply: true })
    expect(report.create).toEqual(['a112-after'])
    expect(report.failed).toEqual([{ handle: 'a112-half', reason: 'the fact was refused' }])
    expect(await brandBy('handle', 'a112-half')).toBeUndefined()
    expect(await brandBy('handle', 'a112-after')).toBeDefined()
  })
})

describe('reading brands.jsonl', () => {
  const lines = (...values: unknown[]): string => values.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n') + '\n'

  it('keeps only the fields a brand is loaded from, and skips blank lines', () => {
    const { brands, rejected } = parseBrandsFile(
      lines({ handle: 'a112-x', name: '  Spaced  ', country: '', story: 'Made up', status: 'active', underRetail: true }, '', '   '),
    )
    expect(rejected).toEqual([])
    expect(brands).toEqual([{ handle: 'a112-x', name: 'Spaced', story: 'Made up', facts: [] }])
  })

  it('rejects a line it cannot load safely, with its line number', () => {
    const { brands, rejected } = parseBrandsFile(
      lines(
        'not json',
        [1],
        { name: 'No handle' },
        { handle: 'Bad Handle', name: 'x' },
        { handle: 'a112-noname' },
        { handle: 'a112-vis', name: 'x', shopifyVisibility: 'maybe' },
        { handle: 'a112-type', name: 'x', country: 5 },
        { handle: 'a112-one', name: 'x' },
        { handle: 'a112-one', name: 'twice' },
        { handle: 'a112-two', sourceHandle: 'a112-one', name: 'same Shopify record' },
      ),
    )
    expect(brands.map((brand) => brand.handle)).toEqual(['a112-one'])
    expect(rejected.map((entry) => entry.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 9, 10])
    expect(rejected.every((entry) => entry.reason.length > 0)).toBe(true)
  })

  it('leaves out a fact with no web link and says so', () => {
    const { brands, rejected, droppedFacts } = parseBrandsFile(
      lines({
        handle: 'a112-f',
        name: 'x',
        facts: [
          { statement: 'Good', sourceUrl: 'https://example.com/g' },
          { statement: 'No link' },
          { statement: '', sourceUrl: 'https://example.com/e' },
          { statement: 'Script', sourceUrl: 'javascript:alert(1)' },
        ],
      }),
    )
    expect(rejected).toEqual([])
    expect(brands[0].facts).toEqual([{ statement: 'Good', sourceUrl: 'https://example.com/g' }])
    expect(droppedFacts.map((entry) => entry.handle)).toEqual(['a112-f', 'a112-f', 'a112-f'])
  })
})

describe('the command', () => {
  it('is a dry run unless --apply is given, and refuses anything it does not know', () => {
    expect(parseLoadOptions(['--file', 'brands.jsonl'])).toEqual({ file: 'brands.jsonl', apply: false })
    expect(parseLoadOptions(['--file', 'brands.jsonl', '--apply'])).toEqual({ file: 'brands.jsonl', apply: true })
    for (const bad of [[], ['--apply'], ['--file'], ['--file', '--apply'], ['--file', 'a', '--live'], ['--file', 'a', '--file', 'b'], ['--file', 'a', '--apply', '--apply']]) {
      expect(() => parseLoadOptions(bad), bad.join(' ')).toThrow(/refused/)
    }
  })

  it('shows the person running it which brands are left for the owner', () => {
    const report: LoadReport = { applied: false, create: [], fill: [], skip: [], forOwner: [{ handle: 'a112-lived', reason: 'why' }], failed: [], facts: 0 }
    const printed = reportLines(report, { brands: [], rejected: [], droppedFacts: [] })
    expect(printed).toContain('Brands left for the owner: 1')
    expect(printed).toContain('  a112-lived: why')
  })

  it("signs the loading in the importer's name, and only when there is exactly one such account", async () => {
    expect((await findImporterAccount(payload)).email).toBe('system-a112@example.test')
    const second = await payload.create({ collection: 'users', data: { email: 'system2-a112@example.test', password: PASSWORD, role: 'system' } })
    await expect(findImporterAccount(payload)).rejects.toThrow(/exactly one/)
    await payload.delete({ collection: 'users', id: second.id })
  })
})
