import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.6 (plan v2 Task 8, slices 8.5 and 8.6; ADM-1, ADM-4, R11, D7, D11, PRD 7.4): the save-time rules for watches,
// with the plan's test text. The tests run in order and share records, as the plan's do. Payload drops a field an
// account may not write without any error, so owner-only values are read back. Test values only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
let owner: Actor
let editor: Actor
let sales: Actor
let system: Actor
let brandId: number
let watch: Watch
beforeAll(async () => {
  const make = async (role: 'owner' | 'editor' | 'sales' | 'system') => {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-b16w@example.test`, password: PASSWORD, role } })
    return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
  }
  owner = await make('owner')
  editor = await make('editor')
  sales = await make('sales')
  system = await make('system')
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'halios', name: 'Halios' } as Brand })).id
  watch = await payload.create({ collection: 'watches', data: { handle: 'halios-1', brand: brandId, title: 'Seaforth' } as Watch })
})

const retailer = { retailerName: 'Example retailer', url: 'https://example.com/retailers', checkedOn: '2026-12-10', verified: true }
const comparison = {
  percent: 30,
  reference: 'AB123',
  mrp: 1000,
  comparedPrice: 700,
  currency: 'INR',
  mrpUrl: 'https://example.com/mrp',
  comparedUrl: 'https://example.com/price',
  checkedOn: '2026-12-10',
  verified: true,
}
const source = 'https://example.com/w'
const brandData = (d: Partial<Brand>) => d as Brand
const watchData = (d: Partial<Watch>) => d as Watch
const watchById = (id: number) => payload.findByID({ collection: 'watches', id })
const byHandle = async (collection: 'watches' | 'brands', handle: string) =>
  (await payload.find({ collection, where: { handle: { equals: handle } } })).docs[0]
const jc1 = () => byHandle('watches', 'jc-1') as Promise<Watch>

it('D7: a percentage needs evidence for this exact reference, and goes off if the reference changes', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'jacob-co', name: 'Jacob & Co.', underRetail: true, underRetailEvidence: retailer }),
  })
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'jc-1', brand: brand.id, title: 'One', reference: 'AB123' }) })
  await expect(
    payload.update({
      collection: 'watches',
      id: piece.id,
      data: { percentClaim: { ...comparison, reference: 'AB124' } },
      user: owner,
      overrideAccess: false,
    }),
  ).rejects.toThrow(/reference/i)
  await expect(
    payload.update({
      collection: 'watches',
      id: piece.id,
      data: { percentClaim: { ...comparison, comparedPrice: 900 } },
      user: owner,
      overrideAccess: false,
    }),
  ).rejects.toThrow(/percentage/i)
  const saved = await payload.update({ collection: 'watches', id: piece.id, data: { percentClaim: comparison }, user: owner, overrideAccess: false })
  expect(saved.percentClaim?.verified).toBe(true)
  const renumbered = await payload.update({ collection: 'watches', id: piece.id, data: { reference: 'AB999' }, user: owner, overrideAccess: false })
  expect(renumbered.percentClaim?.verified).toBe(false)
  expect((await watchById(piece.id)).percentClaim?.verified).toBe(false)
})
it('D7: neither an editor nor the importer account can switch on a badge or a percentage, or change its proof', async () => {
  const { id } = await jc1()
  for (const user of [editor, system]) {
    await payload.update({ collection: 'watches', id, data: { percentClaim: { ...comparison, reference: 'AB999' } }, user, overrideAccess: false })
  }
  expect((await jc1()).percentClaim?.verified).toBe(false)
  const brand = await payload.create({
    collection: 'brands',
    user: system,
    overrideAccess: false,
    data: brandData({ handle: 'trilobe', name: 'Trilobe', underRetail: true, underRetailEvidence: retailer }),
  })
  expect(brand.underRetail).toBe(false)
  const jacob = (await byHandle('brands', 'jacob-co')) as Brand
  const born = await payload.create({
    collection: 'watches',
    user: system,
    overrideAccess: false,
    data: watchData({ handle: 'jc-2', brand: jacob.id, title: 'Two', reference: 'AB123', percentClaim: comparison }),
  })
  expect((await watchById(born.id)).percentClaim?.verified).not.toBe(true)
  await payload.update({
    collection: 'brands',
    id: jacob.id,
    user: editor,
    overrideAccess: false,
    data: { underRetailEvidence: { ...retailer, retailerName: 'Typed by an editor' } },
  })
  expect((await payload.findByID({ collection: 'brands', id: jacob.id })).underRetailEvidence?.retailerName).toBe('Example retailer')
})
it('D7: taking a brand’s badge away switches its percentages off, and its watches can still be edited', async () => {
  const { id } = await jc1()
  await payload.update({ collection: 'watches', id, data: { percentClaim: { ...comparison, reference: 'AB999' } }, user: owner, overrideAccess: false })
  expect((await jc1()).percentClaim?.verified).toBe(true)
  const jacob = (await byHandle('brands', 'jacob-co')) as Brand
  await payload.update({ collection: 'brands', id: jacob.id, data: { underRetail: false }, user: owner, overrideAccess: false })
  expect((await jc1()).percentClaim?.verified).toBe(false)
  await payload.update({ collection: 'watches', id, data: { title: 'Still editable' }, user: editor, overrideAccess: false })
  expect((await jc1()).title).toBe('Still editable')
})
it('D7: a percentage needs the brand’s own badge', async () => {
  const { id } = await jc1()
  await expect(
    payload.update({ collection: 'watches', id, data: { percentClaim: { ...comparison, reference: 'AB999' } }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/badge/i)
})
it('D7: moving a watch to another brand switches its percentage off', async () => {
  const badged = (handle: string) =>
    payload.create({
      collection: 'brands',
      user: owner,
      overrideAccess: false,
      data: brandData({ handle, name: handle, underRetail: true, underRetailEvidence: retailer }),
    })
  const [from, to] = [await badged('lorier'), await badged('straum')]
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'lorier-1', brand: from.id, title: 'One', reference: 'AB123' }) })
  await payload.update({ collection: 'watches', id: piece.id, data: { percentClaim: comparison }, user: owner, overrideAccess: false })
  const moved = await payload.update({ collection: 'watches', id: piece.id, data: { brand: to.id }, user: owner, overrideAccess: false })
  expect(moved.percentClaim?.verified).toBe(false)
  expect((await watchById(piece.id)).percentClaim?.verified).toBe(false)
})
it('D11: only the owner can make a watch active', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'ming', name: 'Ming', status: 'active' }) })
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'ming-1', brand: brand.id, title: 'One', sourceUrl: source }) })
  for (const user of [editor, system]) {
    await expect(
      payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user, overrideAccess: false }),
    ).rejects.toThrow(/owner/i)
    await expect(
      payload.create({
        collection: 'watches',
        user,
        overrideAccess: false,
        data: watchData({ handle: `ming-by-${user.role}`, brand: brand.id, title: 'X', sourceUrl: source, status: 'active' }),
      }),
    ).rejects.toThrow(/owner/i)
  }
  expect((await watchById(piece.id)).status).toBe('draft')
  const live = await payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user: owner, overrideAccess: false })
  expect(live.status).toBe('active')
  const edited = await payload.update({ collection: 'watches', id: piece.id, data: { subtitle: 'Edited' }, user: editor, overrideAccess: false })
  expect(edited).toMatchObject({ subtitle: 'Edited', status: 'active' })
})
it('D11: not even the owner can make a watch live under a draft brand', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'ochs-und-junior', name: 'Ochs und Junior' }) })
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'oj-1', brand: brand.id, title: 'One', sourceUrl: source }) })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/brand is not active/i)
})
it('D7: a watch held for a price quote cannot go live, and an editor cannot remove the hold', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'anordain', name: 'anOrdain', status: 'active' }) })
  const piece = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'anordain-1', brand: brand.id, title: 'One', sourceUrl: source, holdReasons: ['description quotes a price not yet checked'] }),
  })
  await payload.update({ collection: 'watches', id: piece.id, data: { holdReasons: [] }, user: editor, overrideAccess: false })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/price/i)
  // The owner may lift the hold; then the watch may go live.
  await payload.update({ collection: 'watches', id: piece.id, data: { holdReasons: [] }, user: owner, overrideAccess: false })
  const live = await payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user: owner, overrideAccess: false })
  expect(live.status).toBe('active')
})
it('D7, D11: what the importer account records on a new watch is really saved', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'fears', name: 'Fears' }) })
  const recorded = {
    sourceHandle: 'fears-1',
    shopifyVisibility: 'live' as const,
    shopifySource: 'theme_file' as const,
    holdReasons: ['description quotes a price not yet checked'],
  }
  const { id } = await payload.create({
    collection: 'watches',
    user: system,
    overrideAccess: false,
    data: watchData({ handle: 'fears-1', brand: brand.id, title: 'One', ...recorded }),
  })
  await payload.update({ collection: 'watches', id, data: { importHash: 'abc' }, user: system, overrideAccess: false })
  await payload.update({ collection: 'watches', id, data: { sourceHandle: 'changed' }, user: editor, overrideAccess: false })
  await payload.update({ collection: 'watches', id, data: { shopifyVisibility: 'hidden', holdReasons: [] }, user: system, overrideAccess: false })
  expect(await watchById(id)).toMatchObject({ ...recorded, importHash: 'abc' })
})
it('R11: a watch without a source URL cannot be made active', async () => {
  await expect(payload.update({ collection: 'watches', id: watch.id, data: { status: 'active' } })).rejects.toThrow(/source URL/i)
})
it('R11: a retail price needs its source link, in dollars or in its own currency', async () => {
  await expect(payload.update({ collection: 'watches', id: watch.id, data: { retailPriceUsd: 1000 } })).rejects.toThrow(/source/i)
  await expect(
    payload.update({ collection: 'watches', id: watch.id, data: { retailPriceOriginal: 1000, retailCurrency: 'CHF' } }),
  ).rejects.toThrow(/source/i)
  const priced = await payload.update({
    collection: 'watches',
    id: watch.id,
    data: { retailPriceUsd: 1000, retailSourceUrl: 'https://example.com/retail' },
  })
  expect(priced.retailPriceUsd).toBe(1000)
  await expect(payload.update({ collection: 'watches', id: watch.id, data: { retailSourceUrl: null } })).rejects.toThrow(/source/i)
})
it('PRD 7.4: a brand the owner marks excluded cannot have active watches', async () => {
  await payload.update({ collection: 'brands', id: brandId, data: { excluded: true }, user: owner, overrideAccess: false })
  await expect(
    payload.update({ collection: 'watches', id: watch.id, data: { status: 'active', sourceUrl: source } }),
  ).rejects.toThrow(/excluded/i)
})
it('D11: a live watch cannot lose what made it eligible, and goes back to draft with its brand', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'venezianico', name: 'Venezianico', status: 'active' }) })
  const live = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'vz-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active' }),
  })
  await expect(
    payload.update({ collection: 'watches', id: live.id, data: { sourceUrl: null }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/source URL/i)
  await expect(
    payload.update({ collection: 'watches', id: live.id, data: { brand: brandId }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/brand is excluded/i)
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false })
  expect((await watchById(live.id)).status).toBe('draft')
})
it('D11: nobody can unlock a handle by clearing the “has been live” mark', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'zelos', name: 'Zelos', status: 'active' }) })
  const piece = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'zelos-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active', shopifyVisibility: 'hidden' }),
  })
  await payload.update({ collection: 'watches', id: piece.id, data: { status: 'draft', everActive: false }, user: editor, overrideAccess: false })
  expect((await watchById(piece.id)).everActive).toBe(true)
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { handle: 'zelos-2' }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/handle/i)
})
it('sales cannot change a watch', async () => {
  await expect(
    payload.update({ collection: 'watches', id: watch.id, data: { title: 'x' }, user: sales, overrideAccess: false }),
  ).rejects.toThrow()
})
it('D11: a draft that was live on Shopify keeps its handle; the owner may rename it and a redirect is kept', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'farer', name: 'Farer' }) })
  const piece = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'farer-1', brand: brand.id, title: 'One', shopifyVisibility: 'live' }),
  })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { handle: 'farer-2' }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/handle/i)
  await payload.update({ collection: 'watches', id: piece.id, data: { handle: 'farer-2' }, user: owner, overrideAccess: false })
  const { docs } = await payload.find({ collection: 'redirects', where: { from: { equals: 'farer-1' } } })
  expect(docs[0]).toMatchObject({ kind: 'watch', to: 'farer-2' })
})
it('an old handle that still redirects cannot be given to another watch', async () => {
  await expect(
    payload.create({ collection: 'watches', data: watchData({ handle: 'farer-1', brand: brandId, title: 'Another' }) }),
  ).rejects.toThrow(/redirect/i)
})
it('a watch may take back its own old handle, and the old redirect goes', async () => {
  const piece = (await byHandle('watches', 'farer-2')) as Watch
  await payload.update({ collection: 'watches', id: piece.id, data: { handle: 'farer-1' }, user: owner, overrideAccess: false })
  const { docs } = await payload.find({ collection: 'redirects', where: { kind: { equals: 'watch' } } })
  expect(docs.map((r) => [r.from, r.to])).toEqual([['farer-2', 'farer-1']])
})
it('nothing in the catalogue can be deleted, so a repeat import cannot bring it back', async () => {
  const empty = await payload.create({ collection: 'brands', data: brandData({ handle: 'maen', name: 'Maen' }) })
  const asOwner = { user: owner, overrideAccess: false as const }
  await expect(payload.delete({ collection: 'watches', id: watch.id, ...asOwner })).rejects.toThrow(/not allowed/i)
  await expect(payload.delete({ collection: 'brands', id: empty.id, ...asOwner })).rejects.toThrow(/not allowed/i)
})

// Independent review of 16 Dec 2026: the fixes below each start from a test that failed first.
it('D11: a save of a live watch that overlaps its brand going offline cannot leave the watch live', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'race-brand', name: 'Race', status: 'active' }) })
  const piece = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'race-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active' }),
  })
  const transactionID = await payload.db.beginTransaction()
  if (transactionID === null) throw new Error('the test database must support transactions')
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false, req: { transactionID } })
  const overlapping = payload
    .update({ collection: 'watches', id: piece.id, data: { subtitle: 'saved meanwhile' }, user: system, overrideAccess: false })
    .then(
      () => 'saved',
      () => 'refused',
    )
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  await payload.db.commitTransaction(transactionID)
  await overlapping
  expect((await watchById(piece.id)).status).toBe('draft')
})
it('D7: changing a verified percentage is checked again', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'baltic', name: 'Baltic', underRetail: true, underRetailEvidence: retailer }),
  })
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'baltic-1', brand: brand.id, title: 'One', reference: 'AB123' }) })
  await payload.update({ collection: 'watches', id: piece.id, data: { percentClaim: comparison }, user: owner, overrideAccess: false })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { percentClaim: { ...comparison, percent: 45 } }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/percentage/i)
  expect((await watchById(piece.id)).percentClaim?.percent).toBe(30)
})
it.each(['see brand site', 'https://wa.me/123', 'ftp://example.com/list'])('R11: a retail price with a source that is not a web link (%s) is refused', async (link) => {
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: `retail-${link.length}`, brand: brandId, title: 'One' }) })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { retailPriceUsd: 1000, retailSourceUrl: link }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/retail/i)
  expect((await watchById(piece.id)).retailPriceUsd ?? null).toBeNull()
})
it('D11: an editor making an incomplete watch live hears "only the owner" first', async () => {
  const piece = await payload.create({ collection: 'watches', data: watchData({ handle: 'no-source-1', brand: brandId, title: 'One' }) })
  await expect(
    payload.update({ collection: 'watches', id: piece.id, data: { status: 'active' }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/only the owner/i)
})
it('D11: a handle change that fails later in the same save leaves no redirect behind (bulk edit)', async () => {
  const piece = await payload.create({
    collection: 'watches',
    user: owner,
    overrideAccess: false,
    data: watchData({ handle: 'bulk-1', brand: brandId, title: 'One', shopifyVisibility: 'live' }),
  })
  const result = await payload.update({
    collection: 'watches',
    where: { id: { equals: piece.id } },
    data: { handle: 'bulk-2', caseDiameterMm: -1 },
    user: owner,
    overrideAccess: false,
  })
  expect(result.errors).toHaveLength(1)
  expect((await watchById(piece.id)).handle).toBe('bulk-1')
  expect((await payload.find({ collection: 'redirects', where: { from: { equals: 'bulk-1' } } })).docs).toHaveLength(0)
})
