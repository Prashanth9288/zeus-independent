import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'
import { NO_SOURCE, loadRightsReport } from '@/server/legal/rights-report'

// B-3.5 (P3-03, rule R9): the photo-rights report reads the photos, brands and watches tables as the signed-in person
// (their read rules apply) and changes nothing. The tests look only at their own brands (names starting "B35 "),
// so they do not depend on what else is in the test database. Made-up test values only.
const payload = await getPayload({ config })
const PASSWORD = 'long-enough-password-1'
type Actor = User & { collection: 'users' }
let sales: Actor

const cdn = (name: string) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/files/b35-${name}`
const NORTH = 'B35 Atelier North'
const SOUTH = 'B35 Maison South'

beforeAll(async () => {
  const made = await payload.create({ collection: 'users', data: { email: 'sales-b35@example.test', password: PASSWORD, role: 'sales' } })
  sales = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }

  const north = (await payload.create({ collection: 'brands', data: { handle: 'b35-north', name: NORTH } as Brand })).id
  const south = (await payload.create({ collection: 'brands', data: { handle: 'b35-south', name: SOUTH, status: 'archived' } as Brand })).id
  const watch = async (handle: string, brand: number, title: string) =>
    (await payload.create({ collection: 'watches', data: { handle, brand, title } as Watch })).id
  const one = await watch('b35-one', north, 'B35 One')
  const two = await watch('b35-two', south, 'B35 Two')

  // Photos go straight into the table: a new photo link would otherwise be checked against Shopify over the network.
  const photo = (watch: number, brand: number, name: string, permission: string, sourceUrl: string | null, credit: string | null) =>
    payload.db.create({
      collection: 'images',
      data: { watch, brand, url: cdn(name), permission, position: 0, credit, sourceUrl, alt: 'A photo', fillFrame: false },
    })
  await photo(one, north, 'front.jpg', 'public_credited', 'https://www.b35-north.example/press', 'B35 North press')
  await photo(one, north, 'back.jpg', 'cleared', 'https://b35-lens.example/one', 'B35 Lens')
  await photo(two, south, 'side.jpg', 'not_cleared', null, null)
  await photo(two, south, 'wrist.jpg', 'removed_on_request', 'https://b35-forum.example/t/1', 'B35 Forum')
  await photo(two, south, 'box.jpg', 'public_credited', 'https://b35-lens.example/two', 'B35 Lens')
})

const ours = (names: string[]) => names.filter((n) => n.startsWith('B35 '))

describe('loadRightsReport', () => {
  it('lists each of our photos under its state, brand and source, archived brands included', async () => {
    const report = await loadRightsReport(payload, sales)
    const where = (state: string) =>
      report.states
        .find((s) => s.state === state)!
        .brands.filter((b) => b.name.startsWith('B35 '))
        .flatMap((b) => b.sources.flatMap((src) => src.images.map((i) => [b.name, src.source, i.watch, i.url, i.credit])))
    expect(where('public_credited')).toEqual([
      [NORTH, 'b35-north.example', 'B35 One', cdn('front.jpg'), 'B35 North press'],
      [SOUTH, 'b35-lens.example', 'B35 Two', cdn('box.jpg'), 'B35 Lens'],
    ])
    expect(where('cleared')).toEqual([[NORTH, 'b35-lens.example', 'B35 One', cdn('back.jpg'), 'B35 Lens']])
    expect(where('not_cleared')).toEqual([[SOUTH, NO_SOURCE, 'B35 Two', cdn('side.jpg'), null]])
    expect(where('removed_on_request')).toEqual([[SOUTH, 'b35-forum.example', 'B35 Two', cdn('wrist.jpg'), 'B35 Forum']])
    expect(report.total).toBe(report.states.reduce((n, s) => n + s.count, 0))
    expect(report.total).toBe((await payload.count({ collection: 'images', overrideAccess: true })).totalDocs)
  })

  it('lists the sources still at public_credited, and not a source whose only photo is cleared', async () => {
    const { stillPublicCredited } = await loadRightsReport(payload, sales)
    expect(stillPublicCredited.find((s) => s.source === 'b35-north.example')).toEqual({
      source: 'b35-north.example',
      brands: [NORTH],
      images: 1,
      credits: ['B35 North press'],
    })
    expect(ours(stillPublicCredited.find((s) => s.source === 'b35-lens.example')!.brands)).toEqual([SOUTH])
    expect(stillPublicCredited.some((s) => s.source === 'b35-forum.example')).toBe(false)
  })

  it('reads as the signed-in person: a person without the right to read the catalogue gets nothing', async () => {
    await expect(loadRightsReport(payload, { ...sales, role: 'not-a-role' } as unknown as Actor)).rejects.toThrow()
  })

  it('changes no photo', async () => {
    const snapshot = async () =>
      (await payload.find({ collection: 'images', pagination: false, depth: 0, sort: 'id', overrideAccess: true })).docs.map((d) => [
        d.id,
        d.permission,
        d.updatedAt,
      ])
    const before = await snapshot()
    await loadRightsReport(payload, sales)
    expect(await snapshot()).toEqual(before)
  })
})
