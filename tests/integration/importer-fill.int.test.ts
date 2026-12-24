import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.6 follow-up for A-1.12 (review of PR #61): the importer account may fill where a brand came from
// (sourceHandle, shopifyVisibility, shopifySource) on an existing brand only while the stored value is still empty
// and the brand has never been active, and may fill sourceHandle only with the brand's own handle, so the brand
// loader never needs overrideAccess. A value already stored is changed only by the owner; an editor never sets one.
// Watches keep the older rule (no watch loader fills them yet), and holdReasons stays owner-only after create. Every
// value is read back from the database, because Payload drops a field an account may not write without any error.
// Test values only, for the disposable test database.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
let owner: Actor
let editor: Actor
let system: Actor
beforeAll(async () => {
  const make = async (role: 'owner' | 'editor' | 'system') => {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-fill@example.test`, password: PASSWORD, role } })
    return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
  }
  owner = await make('owner')
  editor = await make('editor')
  system = await make('system')
})

const brandData = (d: Partial<Brand>) => d as Brand
const watchData = (d: Partial<Watch>) => d as Watch
const recorded = (doc: { sourceHandle?: string | null; shopifyVisibility?: string | null; shopifySource?: string | null }) => ({
  sourceHandle: doc.sourceHandle ?? null,
  shopifyVisibility: doc.shopifyVisibility ?? null,
  shopifySource: doc.shopifySource ?? null,
})
const nothing = { sourceHandle: null, shopifyVisibility: null, shopifySource: null }
const handMade = (handle: string, extra: Partial<Brand> = {}) =>
  payload.create({ collection: 'brands', user: owner, overrideAccess: false, data: brandData({ handle, name: handle, ...extra }) })
const asSystem = (id: number, data: Partial<Brand>) => payload.update({ collection: 'brands', id, data, user: system, overrideAccess: false })
const storedBrand = async (id: number) => recorded(await payload.findByID({ collection: 'brands', id }))

it('the importer fills the empty source fields of a brand made by hand', async () => {
  const brand = await handMade('fill-a')
  expect(await storedBrand(brand.id)).toEqual(nothing)

  await asSystem(brand.id, { sourceHandle: 'fill-a', shopifyVisibility: 'live', shopifySource: 'metaobject' })

  expect(await storedBrand(brand.id)).toEqual({ sourceHandle: 'fill-a', shopifyVisibility: 'live', shopifySource: 'metaobject' })
})

it('the importer fills only the fields that are empty and never overwrites a stored value', async () => {
  const brand = await handMade('fill-b', { shopifyVisibility: 'hidden' })

  await asSystem(brand.id, { sourceHandle: 'fill-b', shopifyVisibility: 'live', shopifySource: 'metaobject' })
  expect(await storedBrand(brand.id)).toEqual({ sourceHandle: 'fill-b', shopifyVisibility: 'hidden', shopifySource: 'metaobject' })

  await asSystem(brand.id, { sourceHandle: 'changed', shopifySource: 'theme_file' })
  expect(await storedBrand(brand.id)).toEqual({ sourceHandle: 'fill-b', shopifyVisibility: 'hidden', shopifySource: 'metaobject' })
})

it("the importer fills sourceHandle only with the brand's own handle; a different one waits for the owner", async () => {
  const brand = await handMade('fill-e')

  await asSystem(brand.id, { sourceHandle: 'someone-else', shopifyVisibility: 'live' })
  expect(await storedBrand(brand.id)).toEqual({ sourceHandle: null, shopifyVisibility: 'live', shopifySource: null })

  await payload.update({ collection: 'brands', id: brand.id, data: { sourceHandle: 'fill-e-shopify' }, user: owner, overrideAccess: false })
  expect((await storedBrand(brand.id)).sourceHandle).toBe('fill-e-shopify')
})

it('the importer fills nothing on a brand that has ever been active, even after it went back to draft', async () => {
  const brand = await payload.create({ collection: 'brands', data: brandData({ handle: 'fill-f', name: 'Fill F', status: 'active' }) })
  await payload.update({ collection: 'brands', id: brand.id, data: { status: 'draft' }, user: owner, overrideAccess: false })
  const stored = await payload.findByID({ collection: 'brands', id: brand.id })
  expect(stored).toMatchObject({ everActive: true, status: 'draft' })
  expect(recorded(stored)).toEqual(nothing)

  await asSystem(brand.id, { sourceHandle: 'fill-f', shopifyVisibility: 'live', shopifySource: 'metaobject' })

  expect(await storedBrand(brand.id)).toEqual(nothing)
})

it('an editor cannot fill an empty source field; the owner still sets and changes them', async () => {
  const brand = await handMade('fill-c')

  await payload.update({
    collection: 'brands',
    id: brand.id,
    data: { sourceHandle: 'fill-c', shopifyVisibility: 'live', shopifySource: 'metaobject' },
    user: editor,
    overrideAccess: false,
  })
  expect(await storedBrand(brand.id)).toEqual(nothing)

  await payload.update({ collection: 'brands', id: brand.id, data: { sourceHandle: 'fill-c-owner', shopifyVisibility: 'hidden' }, user: owner, overrideAccess: false })
  await payload.update({ collection: 'brands', id: brand.id, data: { shopifyVisibility: 'live' }, user: owner, overrideAccess: false })
  expect(await storedBrand(brand.id)).toMatchObject({ sourceHandle: 'fill-c-owner', shopifyVisibility: 'live' })
})

it('watches keep the older rule: the importer cannot fill the source fields or holdReasons of an existing watch', async () => {
  const brand = await handMade('fill-d')
  const piece = await payload.create({
    collection: 'watches',
    user: owner,
    overrideAccess: false,
    data: watchData({ handle: 'fill-d-1', brand: brand.id, title: 'One', sourceUrl: 'https://example.com/w' }),
  })

  await payload.update({
    collection: 'watches',
    id: piece.id,
    data: {
      sourceHandle: 'fill-d-1',
      shopifyVisibility: 'live',
      shopifySource: 'metaobject',
      holdReasons: ['description quotes a price not yet checked'],
    },
    user: system,
    overrideAccess: false,
  })

  const stored = await payload.findByID({ collection: 'watches', id: piece.id })
  expect(recorded(stored)).toEqual(nothing)
  expect(stored.holdReasons ?? []).toEqual([])
})
