import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.6 (plan v2 Task 8, slices 8.5 and 8.6; ADM-1, ADM-4, R3, R4, R5, D7, D11, PRD 7.4): the save-time rules for
// brands, with the plan's test text. Payload drops a field an account may not write without any error, so every
// owner-only value is read back from the database. Test values only, for the disposable test database.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
let owner: Actor
let editor: Actor
let system: Actor
beforeAll(async () => {
  const make = async (role: 'owner' | 'editor' | 'system') => {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-b16b@example.test`, password: PASSWORD, role } })
    return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
  }
  owner = await make('owner')
  editor = await make('editor')
  system = await make('system')
})

const retailer = { retailerName: 'Example retailer', url: 'https://example.com/retailers', checkedOn: '2026-12-10', verified: true }
const source = 'https://example.com/w'
const brandData = (d: Partial<Brand>) => d as Brand
const watchData = (d: Partial<Watch>) => d as Watch
const brandById = (id: number) => payload.findByID({ collection: 'brands', id })

it('R5: an excluded brand cannot be created', async () => {
  await expect(payload.create({ collection: 'brands', data: brandData({ handle: 'graham', name: 'Graham' }) })).rejects.toThrow(/excluded/i)
  await expect(payload.create({ collection: 'brands', data: brandData({ handle: 'rolex', name: 'Rolex' }) })).rejects.toThrow(/excluded/i)
})
it('R5: an existing brand cannot be renamed to an excluded handle', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'temporary-name', name: 'T' }) })
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { handle: 'oris' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/excluded/i)
})
it('D7: a brand starts with no badge', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'armin-strom', name: 'Armin Strom' }) })
  expect(brand.underRetail).toBe(false)
})
it('R4: an editor cannot switch the badge on, even with evidence', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: editor,
    overrideAccess: false,
    data: brandData({ handle: 'bremont', name: 'Bremont', underRetail: true, underRetailEvidence: retailer }),
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { underRetail: true }, user: editor, overrideAccess: false })
  expect((await brandById(brand.id)).underRetail).toBe(false)
})
it('D7: nor can the owner without verified retailer evidence', async () => {
  await expect(
    payload.create({
      collection: 'brands',
      user: owner,
      overrideAccess: false,
      data: brandData({ handle: 'czapek', name: 'Czapek', underRetail: true, underRetailEvidence: { ...retailer, verified: false } }),
    }),
  ).rejects.toThrow(/verified/i)
})
it('D7: the owner switches the badge on with complete, verified evidence', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'christopher-ward', name: 'Christopher Ward', underRetail: true, underRetailEvidence: retailer }),
  })
  expect((await brandById(brand.id)).underRetail).toBe(true)
  // An edit that breaks the proof of a badge that is on is refused too.
  await expect(
    payload.update({
      collection: 'brands',
      id: brand.id,
      data: { underRetailEvidence: { ...retailer, url: 'http://example.com/plain' } },
      user: owner,
      overrideAccess: false,
    }),
  ).rejects.toThrow(/https/i)
})
it('model guard: the badge is refused on Patek, even with evidence', async () => {
  await expect(
    payload.create({
      collection: 'brands',
      user: owner,
      overrideAccess: false,
      data: brandData({ handle: 'patek-philippe', name: 'Patek Philippe', underRetail: true, underRetailEvidence: retailer }),
    }),
  ).rejects.toThrow(/under retail/i)
})
it('D11: only the owner can make a brand active, on create or on update', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'ming', name: 'Ming' }) })
  for (const user of [editor, system]) {
    await expect(
      payload.update({ collection: 'brands', id: brand.id, data: { status: 'active' }, user, overrideAccess: false }),
    ).rejects.toThrow(/owner/i)
    await expect(
      payload.create({
        collection: 'brands',
        user,
        overrideAccess: false,
        data: brandData({ handle: `born-live-${user.role}`, name: 'X', status: 'active' }),
      }),
    ).rejects.toThrow(/owner/i)
  }
  expect((await brandById(brand.id)).status).toBe('draft')
  const live = await payload.update({ collection: 'brands', id: brand.id, data: { status: 'active' }, user: owner, overrideAccess: false })
  expect(live.status).toBe('active')
  // An editor may still edit a brand that is already live.
  const edited = await payload.update({ collection: 'brands', id: brand.id, data: { story: 'Edited' }, user: editor, overrideAccess: false })
  expect(edited).toMatchObject({ story: 'Edited', status: 'active' })
})
it('D11: nobody can set or clear the "has been live" mark; the save sets it', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'nodus', name: 'Nodus', everActive: true }),
  })
  expect((await brandById(brand.id)).everActive).toBe(false)
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'active' }, user: owner, overrideAccess: false })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft', everActive: false }, user: owner, overrideAccess: false })
  expect((await brandById(brand.id)).everActive).toBe(true)
})
it('PRD 7.4: excluding a brand takes its live watches offline', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'baltic', name: 'Baltic', status: 'active' }) })
  const live = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'baltic-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active' }),
  })
  const draft = await payload.create({ collection: 'watches', data: watchData({ handle: 'baltic-2', brand: brand.id, title: 'Two' }) })
  await payload.update({ collection: 'brands', id: brand.id, data: { excluded: true }, user: owner, overrideAccess: false })
  expect((await payload.findByID({ collection: 'watches', id: live.id })).status).toBe('archived')
  expect((await payload.findByID({ collection: 'watches', id: draft.id })).status).toBe('draft')
  expect((await brandById(brand.id)).status).toBe('archived')
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { status: 'active' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/excluded/i)
})
it('D11: a brand leaving active in any other way sends its live watches back to draft', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'venezianico', name: 'Venezianico', status: 'active' }) })
  const live = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'vz-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active' }),
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false })
  expect((await payload.findByID({ collection: 'watches', id: live.id })).status).toBe('draft')
})
it('D11: a brand that has been live keeps its handle, even as a draft again; the owner may rename it with a redirect', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'zelos', name: 'Zelos', status: 'active' }) })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false })
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { handle: 'zelos-watches' }, user: editor, overrideAccess: false }),
  ).rejects.toThrow(/handle/i)
  await payload.update({ collection: 'brands', id: brand.id, data: { handle: 'zelos-watches' }, user: owner, overrideAccess: false })
  const { docs } = await payload.find({ collection: 'redirects', where: { from: { equals: 'zelos' } } })
  expect(docs[0]).toMatchObject({ kind: 'brand', to: 'zelos-watches' })
})
it('a brand that was never public may be renamed by an editor, with no redirect', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'draft-only', name: 'D', shopifyVisibility: 'hidden' }) })
  const renamed = await payload.update({ collection: 'brands', id: brand.id, data: { handle: 'draft-only-2' }, user: editor, overrideAccess: false })
  expect(renamed.handle).toBe('draft-only-2')
  expect((await payload.find({ collection: 'redirects', where: { from: { equals: 'draft-only' } } })).totalDocs).toBe(0)
})
it('a handle must be lower-case letters, digits, - and _', async () => {
  await expect(payload.create({ collection: 'brands', data: brandData({ handle: 'Bad Handle', name: 'B' }) })).rejects.toThrow(/handle/i)
})
it('R3: a brand with its own rules cannot be renamed, even by the owner', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'audemars-piguet', name: 'Audemars Piguet' }) })
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { handle: 'ap' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/handle/i)
})
it('R3: Patek Philippe cannot be given a stock link', async () => {
  await expect(
    payload.create({
      collection: 'brands',
      data: brandData({ handle: 'patek-philippe', name: 'Patek Philippe', inStoreCollectionId: 'gid://shopify/Collection/1' }),
    }),
  ).rejects.toThrow(/stock link/i)
})
it('R3: Patek Philippe stays out of ads, even when the owner unticks the box', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'patek-philippe', name: 'Patek Philippe', adsExcluded: false }),
  })
  expect(brand.adsExcluded).toBe(true)
  const saved = await payload.update({ collection: 'brands', id: brand.id, data: { adsExcluded: false }, user: owner, overrideAccess: false })
  expect(saved.adsExcluded).toBe(true)
  expect((await brandById(brand.id)).adsExcluded).toBe(true)
})
it('R2: the owner may put an ordinary brand into ads', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'sinn', name: 'Sinn' }) })
  expect(brand.adsExcluded).toBe(true)
  await payload.update({ collection: 'brands', id: brand.id, data: { adsExcluded: false }, user: owner, overrideAccess: false })
  expect((await brandById(brand.id)).adsExcluded).toBe(false)
})
it('R3, PRD 7.4: an editor cannot change whether a brand is advertised or excluded', async () => {
  const brand = await payload.create({
    collection: 'brands',
    data: brandData({ handle: 'furlan-marri', name: 'Furlan Marri', status: 'active' }),
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { adsExcluded: false, excluded: true }, user: editor, overrideAccess: false })
  expect(await brandById(brand.id)).toMatchObject({ adsExcluded: true, excluded: false, status: 'active' })
})
it('the importer records where a brand came from; afterwards only the owner changes it', async () => {
  const recorded = { sourceHandle: 'halios-src', shopifyVisibility: 'live' as const, shopifySource: 'metaobject' as const }
  const brand = await payload.create({
    collection: 'brands',
    user: system,
    overrideAccess: false,
    data: brandData({ handle: 'halios', name: 'Halios', ...recorded }),
  })
  expect(await brandById(brand.id)).toMatchObject(recorded)
  for (const user of [editor, system]) {
    await payload.update({
      collection: 'brands',
      id: brand.id,
      data: { sourceHandle: 'changed', shopifyVisibility: 'hidden' },
      user,
      overrideAccess: false,
    })
  }
  expect(await brandById(brand.id)).toMatchObject(recorded)
  const byEditor = await payload.create({
    collection: 'brands',
    user: editor,
    overrideAccess: false,
    data: brandData({ handle: 'editor-made', name: 'E', sourceHandle: 'typed', shopifyVisibility: 'hidden' }),
  })
  expect((await brandById(byEditor.id)).sourceHandle ?? null).toBeNull()
})

// Independent review of 16 Dec 2026: the fixes below each start from a test that failed first.
it('D7, AP-7: a save that keeps the badge on is checked again; an editor cannot move a badged brand to India', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'kudoke', name: 'Kudoke', country: 'Germany', underRetail: true, underRetailEvidence: retailer }),
  })
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { country: 'India' }, user: editor, overrideAccess: false }),
  ).rejects.toThrow()
  const stored = await brandById(brand.id)
  expect(stored.country).toBe('Germany')
  expect(stored.underRetail).toBe(true)
  // An ordinary edit of a badged brand still saves.
  await payload.update({ collection: 'brands', id: brand.id, data: { name: 'Kudoke Uhren' }, user: editor, overrideAccess: false })
  expect((await brandById(brand.id)).name).toBe('Kudoke Uhren')
})
it('R5: a brand put on the blocked list after it was loaded can still be archived, and its live watches go offline', async () => {
  const brand = await payload.db.create({ collection: 'brands', data: { handle: 'graham', name: 'Graham', status: 'active', adsExcluded: true } })
  const piece = await payload.db.create({
    collection: 'watches',
    data: { handle: 'graham-1', brand: brand.id, title: 'One', status: 'active', sourceUrl: source },
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'archived' }, user: owner, overrideAccess: false })
  expect((await brandById(brand.id)).status).toBe('archived')
  expect((await payload.findByID({ collection: 'watches', id: piece.id })).status).toBe('draft')
  await expect(
    payload.update({ collection: 'brands', id: brand.id, data: { status: 'active' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow(/excluded/i)
})
it('D11: an editor making a blocked brand live hears "only the owner" first', async () => {
  await expect(
    payload.create({ collection: 'brands', user: editor, overrideAccess: false, data: brandData({ handle: 'oris', name: 'Oris', status: 'active' }) }),
  ).rejects.toThrow(/only the owner/i)
})
it('D11: a live watch is taken offline with its brand even when its stored data breaks a later rule', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'nivada', name: 'Nivada', status: 'active' }) })
  const piece = await payload.create({
    collection: 'watches',
    data: watchData({ handle: 'nivada-1', brand: brand.id, title: 'One', sourceUrl: source, status: 'active' }),
  })
  // Written straight to the database, as data from before these rules would be: a retail price with no source link.
  await payload.db.updateOne({ collection: 'watches', id: piece.id, data: { retailPriceUsd: 1000 } })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false })
  expect((await payload.findByID({ collection: 'watches', id: piece.id })).status).toBe('draft')
})
it('PRD 7.4: excluding a brand that is already a draft still takes any live watch of it offline', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'serica', name: 'Serica' }) })
  const piece = await payload.db.create({
    collection: 'watches',
    data: { handle: 'serica-1', brand: brand.id, title: 'One', status: 'active', sourceUrl: source },
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { excluded: true }, user: owner, overrideAccess: false })
  expect((await payload.findByID({ collection: 'watches', id: piece.id })).status).toBe('archived')
})
it('D11: only the owner writes redirect rows by hand, and one old address has one row', async () => {
  for (const user of [editor, system]) {
    await expect(
      payload.create({ collection: 'redirects', data: { kind: 'watch', from: `by-${user.role}`, to: 'x' }, user, overrideAccess: false }),
    ).rejects.toThrow()
  }
  const row = await payload.create({ collection: 'redirects', data: { kind: 'watch', from: 'old-address', to: 'new-address' }, user: owner, overrideAccess: false })
  for (const user of [editor, system]) {
    await expect(payload.delete({ collection: 'redirects', id: row.id, user, overrideAccess: false })).rejects.toThrow()
    await expect(payload.update({ collection: 'redirects', id: row.id, data: { to: 'elsewhere' }, user, overrideAccess: false })).rejects.toThrow()
  }
  expect((await payload.findByID({ collection: 'redirects', id: row.id })).to).toBe('new-address')
  await expect(
    payload.create({ collection: 'redirects', data: { kind: 'watch', from: 'old-address', to: 'other' }, user: owner, overrideAccess: false }),
  ).rejects.toThrow()
})
