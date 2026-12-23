import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.6 follow-up for A-1.12 (review of PR #61): the importer account may fill where a record came from
// (sourceHandle, shopifyVisibility, shopifySource) on an existing record only while the stored value is still empty,
// so the loader never needs overrideAccess. A value already stored is changed only by the owner; an editor never
// sets one; why a watch is held (holdReasons) stays owner-only after create. Every value is read back from the
// database, because Payload drops a field an account may not write without any error. Test values only.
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
const fill = { sourceHandle: 'fill-src', shopifyVisibility: 'live' as const, shopifySource: 'metaobject' as const }

it('the importer fills the empty source fields of a brand made by hand', async () => {
  const brand = await payload.create({ collection: 'brands', user: owner, overrideAccess: false, data: brandData({ handle: 'fill-a', name: 'Fill A' }) })
  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toEqual({ sourceHandle: null, shopifyVisibility: null, shopifySource: null })

  await payload.update({ collection: 'brands', id: brand.id, data: fill, user: system, overrideAccess: false })

  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toEqual(fill)
})

it('the importer fills only the fields that are empty and never overwrites a stored value', async () => {
  const brand = await payload.create({
    collection: 'brands',
    user: owner,
    overrideAccess: false,
    data: brandData({ handle: 'fill-b', name: 'Fill B', shopifyVisibility: 'hidden' }),
  })

  await payload.update({ collection: 'brands', id: brand.id, data: { ...fill, sourceHandle: 'fill-b-src' }, user: system, overrideAccess: false })

  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toEqual({
    sourceHandle: 'fill-b-src',
    shopifyVisibility: 'hidden',
    shopifySource: 'metaobject',
  })
  await payload.update({ collection: 'brands', id: brand.id, data: { sourceHandle: 'changed', shopifySource: 'theme_file' }, user: system, overrideAccess: false })
  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toMatchObject({ sourceHandle: 'fill-b-src', shopifySource: 'metaobject' })
})

it('an editor cannot fill an empty source field; the owner still sets and changes them', async () => {
  const brand = await payload.create({ collection: 'brands', user: owner, overrideAccess: false, data: brandData({ handle: 'fill-c', name: 'Fill C' }) })

  await payload.update({ collection: 'brands', id: brand.id, data: { ...fill, sourceHandle: 'fill-c-src' }, user: editor, overrideAccess: false })
  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toEqual({ sourceHandle: null, shopifyVisibility: null, shopifySource: null })

  await payload.update({ collection: 'brands', id: brand.id, data: { sourceHandle: 'fill-c-owner', shopifyVisibility: 'hidden' }, user: owner, overrideAccess: false })
  await payload.update({ collection: 'brands', id: brand.id, data: { shopifyVisibility: 'live' }, user: owner, overrideAccess: false })
  expect(recorded(await payload.findByID({ collection: 'brands', id: brand.id }))).toMatchObject({ sourceHandle: 'fill-c-owner', shopifyVisibility: 'live' })
})

it('the same fill rule holds for watches, and holdReasons stays owner-only after create', async () => {
  const brand = await payload.create({ collection: 'brands', user: owner, overrideAccess: false, data: brandData({ handle: 'fill-d', name: 'Fill D' }) })
  const piece = await payload.create({
    collection: 'watches',
    user: owner,
    overrideAccess: false,
    data: watchData({ handle: 'fill-d-1', brand: brand.id, title: 'One', sourceUrl: 'https://example.com/w' }),
  })

  await payload.update({
    collection: 'watches',
    id: piece.id,
    data: { ...fill, sourceHandle: 'fill-d-1-src', holdReasons: ['description quotes a price not yet checked'] },
    user: system,
    overrideAccess: false,
  })

  const stored = await payload.findByID({ collection: 'watches', id: piece.id })
  expect(recorded(stored)).toEqual({ ...fill, sourceHandle: 'fill-d-1-src' })
  expect(stored.holdReasons ?? []).toEqual([])
  await payload.update({ collection: 'watches', id: piece.id, data: { shopifyVisibility: 'hidden' }, user: system, overrideAccess: false })
  expect((await payload.findByID({ collection: 'watches', id: piece.id })).shopifyVisibility).toBe('live')
})
