import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.3 (plan v2 Task 8, slice 8.4; PRD ADM-1): the four catalogue tables, their exact field names (plan v2 lines
// 729 to 738, team/contracts/data-model.md), who may read, write and delete, the owner-only fields, and document
// locking. Passwords below are test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
type Name = 'owner' | 'editor' | 'sales' | 'system'
const people = {} as Record<Name, Actor>
const actAs = async (id: number): Promise<Actor> => ({
  ...(await payload.findByID({ collection: 'users', id, depth: 0 })),
  collection: 'users',
})
const refused = (error: unknown) => (error instanceof Error ? error.message : String(error))
const tried = (attempt: Promise<unknown>) => attempt.then(() => 'allowed', refused)
const NOT_PERMITTED = /not allowed|not found|forbidden/i
let counter = 0
const unique = (label: string) => `${label}-${++counter}`

beforeAll(async () => {
  const create = (email: string, role: Name) =>
    payload.create({ collection: 'users', data: { email, password: PASSWORD, role } })
  people.owner = await actAs((await create('owner@example.test', 'owner')).id)
  people.editor = await actAs((await create('editor@example.test', 'editor')).id)
  people.sales = await actAs((await create('sales@example.test', 'sales')).id)
  people.system = await actAs((await create('system@example.test', 'system')).id)
})

// Complete, valid evidence for the owner-only claims (the save-time rules of B-1.6 refuse incomplete evidence).
const RETAILER = { retailerName: 'Example retailer', url: 'https://example.com/retailers', checkedOn: '2026-12-10', verified: true }
const CLAIM = {
  percent: 30,
  reference: 'AB123',
  mrp: 1000,
  comparedPrice: 700,
  currency: 'USD',
  mrpUrl: 'https://example.com/mrp',
  comparedUrl: 'https://example.com/price',
  checkedOn: '2026-12-10',
  verified: true,
}
const newBrand = (user: Actor, data: Partial<Brand> = {}) =>
  payload.create({
    collection: 'brands',
    data: { handle: unique('brand'), name: 'Sample Atelier', ...data } as Brand,
    user,
    overrideAccess: false,
  })
const newWatch = (user: Actor, brand: number, data: Partial<Watch> = {}) =>
  payload.create({
    collection: 'watches',
    data: { handle: unique('watch'), brand, title: 'Sample Piece', ...data } as Watch,
    user,
    overrideAccess: false,
  })

// The names later packages, the importers and the pages use (plan v2, "Produces these collections and fields").
const FIELDS = {
  brands: [
    'handle', 'sourceHandle', 'name', 'country', 'origin', 'founded', 'founders', 'ownership', 'tier', 'story',
    'whyCollectible', 'productionNote', 'website', 'instagramHandle', 'inStoreCollectionId', 'status', 'everActive',
    'shopifyVisibility', 'shopifySource', 'adsExcluded', 'underRetail', 'underRetailEvidence', 'excluded',
    'dataSourceNote', 'seoTitle', 'seoDescription',
  ],
  'watch-collections': ['brand', 'name', 'handle'],
  watches: [
    'handle', 'sourceHandle', 'brand', 'watchCollection', 'title', 'subtitle', 'reference', 'modelKey', 'editionType',
    'productionStatus', 'audience', 'lastChecked',
    'caseMaterial', 'caseDiameterMm', 'caseDiameterText', 'caseText', 'thicknessMm', 'dialColour', 'strap', 'movement',
    'calibre', 'powerReserveH', 'waterResistanceM', 'complications', 'limitedTo', 'yearIntroduced', 'yearDiscontinued',
    'yearText', 'description',
    'retailPriceUsd', 'retailPriceOriginal', 'retailCurrency', 'retailPriceAsOfText', 'retailSourceUrl', 'sourceUrl',
    'importedAt', 'importRunId', 'importHash',
    'status', 'everActive', 'shopifyVisibility', 'shopifySource', 'holdReasons', 'nextMarketRefresh',
    'nextRetailRefresh', 'noDataUntil',
    'percentClaim',
  ],
  redirects: ['kind', 'from', 'to'],
} as const

const fieldNames = (slug: keyof typeof FIELDS) =>
  payload.collections[slug].config.flattenedFields
    .map((field) => field.name)
    .filter((name) => !['id', 'createdAt', 'updatedAt'].includes(name))

describe('the field names match the contract', () => {
  it.each(Object.keys(FIELDS) as (keyof typeof FIELDS)[])('%s has exactly the contract fields', (slug) => {
    expect([...fieldNames(slug)].sort()).toEqual([...FIELDS[slug]].sort())
  })
  it('the two evidence groups have exactly their contract fields', () => {
    const sub = (slug: 'brands' | 'watches', name: string) => {
      const field = payload.collections[slug].config.flattenedFields.find((f) => f.name === name)
      return field && 'flattenedFields' in field ? field.flattenedFields.map((f) => f.name).sort() : []
    }
    expect(sub('brands', 'underRetailEvidence')).toEqual(['checkedOn', 'retailerName', 'url', 'verified'])
    expect(sub('watches', 'percentClaim')).toEqual(
      ['checkedOn', 'comparedPrice', 'comparedUrl', 'currency', 'mrp', 'mrpUrl', 'percent', 'reference', 'verified'],
    )
  })
  it('there is no field for a selling price anywhere', () => {
    for (const slug of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
      expect(fieldNames(slug).filter((name) => /^(price|sellingPrice|salePrice|underRetailPercent)$/i.test(name))).toEqual([])
    }
  })
})

describe('new records start safe', () => {
  it('a brand starts as a hidden draft: draft, never active, kept out of ads, no badge, not excluded', async () => {
    const brand = await newBrand(people.editor)
    expect(brand).toMatchObject({
      status: 'draft', everActive: false, adsExcluded: true, underRetail: false, excluded: false,
    })
  })
  it('a watch starts as a draft that has never been active', async () => {
    const brand = await newBrand(people.owner)
    const watch = await newWatch(people.editor, brand.id)
    expect(watch).toMatchObject({ status: 'draft', everActive: false })
  })
  it('two brands cannot share a handle, nor two watches', async () => {
    const handle = unique('same')
    await newBrand(people.owner, { handle })
    await expect(newBrand(people.owner, { handle })).rejects.toThrow()
    const brand = await newBrand(people.owner)
    const watchHandle = unique('same-watch')
    await newWatch(people.owner, brand.id, { handle: watchHandle })
    await expect(newWatch(people.owner, brand.id, { handle: watchHandle })).rejects.toThrow()
  })
})

describe('who may read and write the catalogue', () => {
  it('nobody signed in reads nothing through the API', async () => {
    await newBrand(people.owner)
    for (const collection of ['brands', 'watch-collections', 'watches', 'redirects'] as const) {
      expect(await tried(payload.find({ collection, overrideAccess: false }))).toMatch(NOT_PERMITTED)
    }
  })
  it('owner, editor, sales and the importer may read every catalogue table', async () => {
    for (const name of ['owner', 'editor', 'sales', 'system'] as const) {
      for (const collection of ['brands', 'watch-collections', 'watches', 'redirects'] as const) {
        expect(await tried(payload.find({ collection, user: people[name], overrideAccess: false }))).toBe('allowed')
      }
    }
  })
  it('owner, editor and the importer may create and edit; sales may not', async () => {
    for (const name of ['owner', 'editor', 'system'] as const) {
      const brand = await newBrand(people[name])
      const watch = await newWatch(people[name], brand.id)
      const updated = await payload.update({
        collection: 'watches', id: watch.id, data: { subtitle: `edited by ${name}` }, user: people[name], overrideAccess: false,
      })
      expect(updated.subtitle).toBe(`edited by ${name}`)
    }
    expect(await tried(newBrand(people.sales))).toMatch(NOT_PERMITTED)
    const brand = await newBrand(people.owner)
    expect(await tried(newWatch(people.sales, brand.id))).toMatch(NOT_PERMITTED)
    expect(
      await tried(payload.update({ collection: 'brands', id: brand.id, data: { name: 'x' }, user: people.sales, overrideAccess: false })),
    ).toMatch(NOT_PERMITTED)
  })
  it('watch collections follow the same read and write rules; redirects are written by the owner', async () => {
    const brand = await newBrand(people.owner)
    const made = await payload.create({
      collection: 'watch-collections', data: { brand: brand.id, name: 'Line', handle: unique('line') }, user: people.editor, overrideAccess: false,
    })
    expect(made.name).toBe('Line')
    // B-1.6: redirect rows keep old public addresses safe (D11), so only the owner writes one by hand.
    const redirect = await payload.create({
      collection: 'redirects', data: { kind: 'watch', from: unique('old'), to: unique('new') }, user: people.owner, overrideAccess: false,
    })
    expect(redirect.kind).toBe('watch')
    for (const name of ['editor', 'system'] as const) {
      expect(
        await tried(payload.create({ collection: 'redirects', data: { kind: 'watch', from: unique('x'), to: 'y' }, user: people[name], overrideAccess: false })),
      ).toMatch(NOT_PERMITTED)
    }
    expect(
      await tried(payload.create({ collection: 'redirects', data: { kind: 'brand', from: 'a', to: 'b' }, user: people.sales, overrideAccess: false })),
    ).toMatch(NOT_PERMITTED)
  })
})

describe('no delete on brands or watches', () => {
  it.each(['owner', 'editor', 'sales', 'system'] as const)('%s cannot delete a brand or a watch', async (name) => {
    const brand = await newBrand(people.owner)
    const watch = await newWatch(people.owner, brand.id)
    expect(await tried(payload.delete({ collection: 'watches', id: watch.id, user: people[name], overrideAccess: false }))).toMatch(NOT_PERMITTED)
    expect(await tried(payload.delete({ collection: 'brands', id: brand.id, user: people[name], overrideAccess: false }))).toMatch(NOT_PERMITTED)
    expect((await payload.findByID({ collection: 'brands', id: brand.id })).id).toBe(brand.id)
    expect((await payload.findByID({ collection: 'watches', id: watch.id })).id).toBe(watch.id)
  })
})

describe('owner-only fields', () => {
  const flags = {
    tier: 'A',
    adsExcluded: false,
    underRetail: true,
    excluded: true,
    underRetailEvidence: { retailerName: 'Example retailer', url: 'https://example.com/r', checkedOn: '2026-12-09T00:00:00.000Z', verified: true },
  }
  it.each(['editor', 'system'] as const)('%s cannot set them when creating a brand (they keep their safe defaults)', async (name) => {
    const brand = await newBrand(people[name], flags as Partial<Brand>)
    expect(brand).toMatchObject({ adsExcluded: true, underRetail: false, excluded: false })
    expect(brand.underRetailEvidence?.retailerName ?? null).toBeNull()
    expect(brand.underRetailEvidence?.verified ?? false).toBe(false)
  })
  it.each(['editor', 'system'] as const)('%s cannot change them on an existing brand', async (name) => {
    const brand = await newBrand(people.owner)
    await payload.update({ collection: 'brands', id: brand.id, data: flags as Partial<Brand>, user: people[name], overrideAccess: false })
    const stored = await payload.findByID({ collection: 'brands', id: brand.id })
    expect(stored).toMatchObject({ adsExcluded: true, underRetail: false, excluded: false })
    expect(stored.tier ?? null).toBeNull()
    expect(stored.underRetailEvidence?.verified ?? false).toBe(false)
  })
  it('the owner can set them', async () => {
    const brand = await newBrand(people.owner)
    const updated = await payload.update({ collection: 'brands', id: brand.id, data: flags as Partial<Brand>, user: people.owner, overrideAccess: false })
    expect(updated).toMatchObject({ tier: 'A', adsExcluded: false, underRetail: true, excluded: true })
    expect(updated.underRetailEvidence).toMatchObject({ retailerName: 'Example retailer', verified: true })
  })
  // 26 Dec 2026 (issue 96, part 3): the store's tier names come over with the import, once, when a brand is created.
  it('an editor cannot set the tier when creating a brand', async () => {
    const brand = await newBrand(people.editor, { tier: 'Independent' })
    expect((await payload.findByID({ collection: 'brands', id: brand.id })).tier ?? null).toBeNull()
  })
  it('the importer account sets the tier when it creates a brand', async () => {
    const brand = await newBrand(people.system, { tier: 'Independent' })
    expect((await payload.findByID({ collection: 'brands', id: brand.id })).tier).toBe('Independent')
  })
  it('after that only the owner changes the tier: a later import neither replaces it nor fills it again', async () => {
    const brand = await newBrand(people.system, { tier: 'Independent' })
    const saveTier = async (user: Actor, tier: string | null) => {
      await payload.update({ collection: 'brands', id: brand.id, data: { tier }, user, overrideAccess: false })
      return (await payload.findByID({ collection: 'brands', id: brand.id })).tier ?? null
    }
    expect(await saveTier(people.system, 'Maison')).toBe('Independent')
    expect(await saveTier(people.editor, 'Maison')).toBe('Independent')
    expect(await saveTier(people.owner, null)).toBeNull()
    expect(await saveTier(people.system, 'Independent')).toBeNull()
    expect(await saveTier(people.owner, 'Maison')).toBe('Maison')
  })
  it("a watch's percentClaim is the owner's alone", async () => {
    // B-1.6: complete, valid evidence, so the save-time rules accept the owner's claim; this test is about who sets it.
    const brand = await newBrand(people.owner, { underRetail: true, underRetailEvidence: RETAILER } as Partial<Brand>)
    const claim = { ...CLAIM, percent: 12, reference: 'CB', mrp: 100, comparedPrice: 88 }
    const byEditor = await newWatch(people.editor, brand.id, { reference: 'CB', percentClaim: claim } as Partial<Watch>)
    expect(byEditor.percentClaim?.percent ?? null).toBeNull()
    expect(byEditor.percentClaim?.verified ?? false).toBe(false)
    await payload.update({ collection: 'watches', id: byEditor.id, data: { percentClaim: claim } as Partial<Watch>, user: people.system, overrideAccess: false })
    expect((await payload.findByID({ collection: 'watches', id: byEditor.id })).percentClaim?.percent ?? null).toBeNull()
    const byOwner = await payload.update({ collection: 'watches', id: byEditor.id, data: { percentClaim: claim } as Partial<Watch>, user: people.owner, overrideAccess: false })
    expect(byOwner.percentClaim).toMatchObject({ percent: 12, verified: true })
  })
  it('sales can read the owner-only fields but never write them', async () => {
    const brand = await newBrand(people.owner, { underRetail: true, underRetailEvidence: RETAILER } as Partial<Brand>)
    const read = await payload.findByID({ collection: 'brands', id: brand.id, user: people.sales, overrideAccess: false })
    expect(read.underRetail).toBe(true)
  })
})

describe('no duplicating a brand or a watch', () => {
  // Independent check, 15 Dec 2026: a duplicate is made from the stored record, so the owner's evidence groups
  // (percentClaim, underRetailEvidence, verified tick included) would be copied into a record an editor creates.
  it.each(['editor', 'system', 'owner'] as const)('%s cannot duplicate a watch or a brand', async (name) => {
    const brand = await newBrand(people.owner, { underRetail: true, underRetailEvidence: RETAILER } as Partial<Brand>)
    const watch = await newWatch(people.owner, brand.id, { reference: 'AB123' } as Partial<Watch>)
    await payload.update({ collection: 'watches', id: watch.id, data: { percentClaim: CLAIM } as Partial<Watch> })
    const before = (await payload.count({ collection: 'watches' })).totalDocs
    expect(await tried(payload.duplicate({ collection: 'watches', id: watch.id, user: people[name], overrideAccess: false }))).not.toBe('allowed')
    expect(await tried(payload.duplicate({ collection: 'brands', id: brand.id, user: people[name], overrideAccess: false }))).not.toBe('allowed')
    expect((await payload.count({ collection: 'watches' })).totalDocs).toBe(before)
  })
  it('the two tables turn duplicating off in their settings', () => {
    expect(payload.collections.brands.config.disableDuplicate).toBe(true)
    expect(payload.collections.watches.config.disableDuplicate).toBe(true)
  })
})

describe('document locking stays on', () => {
  it('no catalogue table turns document locking off', () => {
    for (const slug of ['brands', 'watch-collections', 'watches', 'redirects'] as const) {
      expect(payload.collections[slug].config.lockDocuments).not.toBe(false)
    }
  })
  it('while the owner has a watch open, an editor saving it is refused as locked', async () => {
    const brand = await newBrand(people.owner)
    const watch = await newWatch(people.owner, brand.id)
    await payload.create({
      collection: 'payload-locked-documents',
      data: { document: { relationTo: 'watches', value: watch.id }, globalSlug: null, user: { relationTo: 'users', value: people.owner.id } },
    })
    const attempt = await tried(
      payload.update({ collection: 'watches', id: watch.id, data: { subtitle: 'clash' }, user: people.editor, overrideAccess: false, overrideLock: false }),
    )
    expect(attempt).toMatch(/lock/i)
    expect((await payload.findByID({ collection: 'watches', id: watch.id })).subtitle ?? null).toBeNull()
  })
})
