import config from '@payload-config'
import { getPayload } from 'payload'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import type { Brand, Image, User, Watch } from '@/payload-types'
import { activateBrand, type ActivationPayload } from '@/server/activation/activate-brand'
import { takeDownPhoto, type PhotosPayload } from '@/server/photos/take-down'
import { readWatchPage } from '@/server/queries/read'

// A-1.7 (PRD ADM-3, rule R9; guide "Done when": a take-down hides the photo and keeps the record): the photos table,
// its link-check hook and the take-down service against the real tables, the audit log (B-1.7) and the watch page's
// own query (B-2.3), on the test database. Shopify is faked: the one HEAD request the hook makes is answered here and
// recorded, so no test touches the network. The tests run in order and share records. Test values only.
const PASSWORD = 'long-enough-password-1'
const SHOP_FOLDER = '/s/files/1/0001/2345/6789/'
const link = (name: string) => `https://cdn.shopify.com${SHOP_FOLDER}files/${name}`
const GOOD = link('a17-front.jpg')
const GONE = link('a17-gone.jpg')
const NOT_A_PICTURE = link('a17-page.jpg')

const answers = new Map([
  [GOOD, { status: 200, type: 'image/jpeg' }],
  [GONE, { status: 404, type: 'text/html' }],
  [NOT_A_PICTURE, { status: 200, type: 'text/html' }],
])
/** Every HEAD request the hook made, in order. */
const asked: string[] = []
const fakeShopify = async (input: unknown, init?: RequestInit): Promise<Response> => {
  if (init?.method !== 'HEAD') throw new Error('a test must not make any other request')
  const address = String(input)
  asked.push(address)
  const answer = answers.get(address)
  if (!answer) throw new Error('a test must not ask about an unknown address')
  return new Response(null, { status: answer.status, headers: { 'content-type': answer.type } })
}

const payload = await getPayload({ config })
const service = payload as unknown as PhotosPayload

type Actor = User & { collection: 'users' }
let owner: Actor
let editor: Actor
let sales: Actor
let system: Actor
let brandId: number
let watchId: number
let photoId: number

const add = (url: string, user: Actor, permission: Image['permission'] = 'not_cleared') =>
  payload.create({
    collection: 'images',
    data: {
      watch: watchId,
      brand: brandId,
      url,
      position: 0,
      permission,
      alt: 'Sample watch, front',
      credit: 'Example photographer',
      sourceUrl: 'https://example.com/photo',
    },
    user,
    overrideAccess: false,
  })
const stored = () => payload.findByID({ collection: 'images', id: photoId })
const page = async () => (await readWatchPage(payload, 'a17-atelier', 'a17-piece'))!
const photoEvents = async () =>
  (
    await payload.find({
      collection: 'audit-events',
      where: { entity: { equals: 'images' }, entityId: { equals: String(photoId) } },
      limit: 100,
    })
  ).docs

beforeAll(async () => {
  vi.stubGlobal('fetch', fakeShopify)
  const make = async (role: 'owner' | 'editor' | 'sales' | 'system') => {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-a17@example.test`, password: PASSWORD, role } })
    return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
  }
  owner = await make('owner')
  editor = await make('editor')
  sales = await make('sales')
  system = await make('system')
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'a17-atelier', name: 'A17 Atelier' } as Brand })).id
  watchId = (
    await payload.create({
      collection: 'watches',
      data: { handle: 'a17-piece', brand: brandId, title: 'Sample piece', reference: 'REF-1', sourceUrl: 'https://example.com/w' } as Watch,
    })
  ).id
  expect(await activateBrand(payload as unknown as ActivationPayload, brandId, owner)).toMatchObject({ ok: true, activated: [watchId] })
})

beforeEach(() => {
  asked.length = 0
  // A shop folder set on this computer must not change what these tests see.
  vi.stubEnv('ZI_SHOP_FILES_PREFIX', '')
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('1. an editor adds a photo: the link is asked about once, and an uncleared photo is not on the watch page', async () => {
  const photo = await add(GOOD, editor)
  photoId = photo.id
  expect(asked).toEqual([GOOD])
  expect(photo.permission).toBe('not_cleared')
  expect((await page()).photos).toEqual([])
})

it('2. a link to another site, a dead link and a link that is not a picture are refused, and nothing is saved', async () => {
  for (const [url, why, requests] of [
    ['https://example.com/a.jpg', /cdn\.shopify\.com/, []],
    [GONE, /200/, [GONE]],
    [NOT_A_PICTURE, /not an image/, [NOT_A_PICTURE]],
  ] as const) {
    asked.length = 0
    await expect(add(url, editor)).rejects.toThrow(why)
    expect(asked).toEqual(requests)
  }
  expect((await payload.count({ collection: 'images' })).totalDocs).toBe(1)
})

it("3. with this shop's folder set, another shop's file is refused before any request", async () => {
  vi.stubEnv('ZI_SHOP_FILES_PREFIX', SHOP_FOLDER)
  await expect(add('https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg', editor)).rejects.toThrow(/own Shopify Files/)
  expect(asked).toEqual([])
  expect((await payload.count({ collection: 'images' })).totalDocs).toBe(1)
})

it('4. a cleared photo with a credit and a source is on the watch page, and its unchanged link is not asked again', async () => {
  await payload.update({ collection: 'images', id: photoId, data: { permission: 'cleared' }, user: owner, overrideAccess: false })
  expect(asked).toEqual([])
  const shown = await page()
  expect(shown.photos.map((photo) => photo.url)).toEqual([GOOD])
  expect(shown.watch.photo?.url).toBe(GOOD)
})

it('5. sales and the system account cannot take it down, and nobody can delete it', async () => {
  for (const user of [sales, system]) {
    expect(await takeDownPhoto(service, photoId, user)).toEqual({ ok: false, reason: 'forbidden' })
  }
  await expect(
    payload.update({ collection: 'images', id: photoId, data: { permission: 'removed_on_request' }, user: sales, overrideAccess: false }),
  ).rejects.toThrow()
  await expect(payload.delete({ collection: 'images', id: photoId, user: owner, overrideAccess: false })).rejects.toThrow()
  expect((await stored()).permission).toBe('cleared')
})

it('6. a take-down hides the photo and keeps the record, even after its link has died', async () => {
  answers.set(GOOD, { status: 404, type: 'text/html' })
  expect(await takeDownPhoto(service, photoId, editor)).toEqual({ ok: true, status: 'removed' })
  expect(asked).toEqual([])
  expect(await stored()).toMatchObject({ url: GOOD, permission: 'removed_on_request', credit: 'Example photographer' })
  const hidden = await page()
  expect(hidden.photos).toEqual([])
  expect(hidden.watch.photo).toBeNull()
})

it('7. the take-down is in the audit log once, and a repeat or an unknown photo adds nothing', async () => {
  const before = await photoEvents()
  expect(before.filter((event) => event.action === 'update' && event.userEmail === editor.email)).toHaveLength(1)
  expect(await takeDownPhoto(service, photoId, editor)).toEqual({ ok: true, status: 'already_removed' })
  expect(await takeDownPhoto(service, 999_999, editor)).toEqual({ ok: false, reason: 'not_found' })
  expect(await photoEvents()).toHaveLength(before.length)
})

// Issue 120. Test 6 made the GOOD link dead, so these photos use a link of their own.
const OTHER = link('a17-back.jpg')
const setPermission = (id: number, permission: Image['permission'], user: Actor) =>
  payload.update({ collection: 'images', id, data: { permission }, user, overrideAccess: false })

it('8. only the owner puts a photo on a page: from an editor or the importer it is stored as not cleared', async () => {
  answers.set(OTHER, { status: 200, type: 'image/jpeg' })
  for (const user of [editor, system]) {
    for (const permission of ['cleared', 'public_credited'] as const) {
      const made = await add(OTHER, user, permission)
      expect(made.permission, `${user.role} creates it as ${permission}`).toBe('not_cleared')
      const changed = await setPermission(made.id, permission, user)
      expect(changed.permission, `${user.role} changes it to ${permission}`).toBe('not_cleared')
    }
  }
  expect((await page()).photos).toEqual([])
  const cleared = await add(OTHER, owner, 'cleared')
  expect(cleared.permission).toBe('cleared')
  expect((await page()).photos.map((photo) => photo.url)).toEqual([OTHER])
  const copy = await payload.duplicate({ collection: 'images', id: cleared.id, user: editor, overrideAccess: false })
  expect(copy.permission, "an editor's copy of a cleared photo").toBe('not_cleared')
  // An editor can still save the rest of a cleared photo.
  const saved = await payload.update({ collection: 'images', id: cleared.id, data: { alt: 'Sample watch, back' }, user: editor, overrideAccess: false })
  expect(saved).toMatchObject({ alt: 'Sample watch, back', permission: 'cleared' })
})

it('9. a photo that was taken down stays down for everyone but the owner', async () => {
  for (const user of [editor, system]) {
    for (const permission of ['cleared', 'public_credited', 'not_cleared'] as const) {
      await setPermission(photoId, permission, user)
      expect((await stored()).permission, `${user.role} to ${permission}`).toBe('removed_on_request')
    }
  }
  await setPermission(photoId, 'not_cleared', owner)
  expect((await stored()).permission).toBe('not_cleared')
})

// Issue 142, point C: the owner clears one picture of one watch. Another picture, or the same one on another watch, is
// something nobody has cleared.
const SWAPPED = link('a17-swapped.jpg')
const change = (id: number, data: Partial<Image>, user: Actor) =>
  payload.update({ collection: 'images', id, data, user, overrideAccess: false })

it('10. another picture or another watch puts a cleared photo back to not cleared, unless the owner does it', async () => {
  answers.set(SWAPPED, { status: 200, type: 'image/jpeg' })
  const other = await payload.create({
    collection: 'watches',
    data: { handle: 'a17-other', brand: brandId, title: 'Other piece', reference: 'REF-2', sourceUrl: 'https://example.com/w2' } as Watch,
  })
  for (const permission of ['cleared', 'public_credited'] as const) {
    for (const user of [editor, system]) {
      for (const data of [{ url: SWAPPED }, { url: SWAPPED, permission }, { watch: other.id }]) {
        const photo = await add(OTHER, owner, permission)
        const name = `${user.role}, ${permission}, ${Object.keys(data).join(' and ')}`
        expect((await change(photo.id, data, user)).permission, name).toBe('not_cleared')
        expect((await page()).photos.map((shown) => shown.url), name).not.toContain(SWAPPED)
      }
    }
    const kept = await add(OTHER, owner, permission)
    expect((await change(kept.id, { url: SWAPPED, watch: other.id }, owner)).permission).toBe(permission)
  }
})

it('11. saving a cleared photo with the same picture and watch keeps it cleared, and a take-down stays one', async () => {
  const photo = await add(OTHER, owner, 'cleared')
  expect((await change(photo.id, { url: OTHER, watch: watchId, credit: 'Example photographer, Geneva' }, editor)).permission).toBe('cleared')
  expect((await change(photo.id, { url: SWAPPED, permission: 'removed_on_request' }, editor)).permission).toBe('removed_on_request')
  expect((await change(photo.id, { url: OTHER }, editor)).permission).toBe('removed_on_request')
})
