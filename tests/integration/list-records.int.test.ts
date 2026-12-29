import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import { compareListings, readListing } from '../../scripts/list-records'

// B-1.15 on the test database, with made-up rows: the listing holds every field of the real tables but updatedAt, a
// save that changes nothing leaves it the same, and a save that changes something shows.
const payload = await getPayload({ config })
let client: pg.Client
let watch: number
let photo: number

beforeAll(async () => {
  const brand = (await payload.create({ collection: 'brands', data: { handle: 'li-atelier', name: 'Li Atelier', status: 'draft' } as Brand })).id
  watch = (
    await payload.create({
      collection: 'watches',
      data: { handle: 'li-one', brand, title: 'One', status: 'draft', holdReasons: ['second in the alphabet', 'a first'] } as Watch,
    })
  ).id
  // Written straight to the table: saving a photo through the admin asks Shopify whether the link is an image.
  photo = (
    await payload.db.create({
      collection: 'images',
      data: { watch, brand, url: 'https://cdn.shopify.com/s/files/1/0000/0001/files/li.jpg', position: 0, credit: 'Li Atelier', sourceUrl: 'https://example.com/li', permission: 'public_credited' },
    })
  ).id
  client = new pg.Client({ connectionString: process.env.DATABASE_URL, options: '-c default_transaction_read_only=on' })
  await client.connect()
})
afterAll(async () => client?.end())

describe('the listing on the test database', () => {
  it('holds every column of the three tables but updated_at, and the lists in their order', async () => {
    const listing = await readListing(client)
    for (const table of ['brands', 'watches', 'images']) {
      const { rows } = await client.query<{ column_name: string }>('SELECT column_name FROM information_schema.columns WHERE table_name = $1', [table])
      const fields = Object.keys(listing[`${table}.jsonl`]![0]!)
      expect(rows.map((row) => row.column_name).filter((name) => !fields.includes(name)), table).toEqual(['updated_at'])
    }
    const one = listing['watches.jsonl']!.find((row) => row.id === watch)!
    expect((one.watches_texts as { path: string; text: string }[]).map((row) => row.text)).toEqual(['second in the alphabet', 'a first'])
  })

  it('stays the same after a save that changes nothing', async () => {
    const before = await readListing(client)
    const { updatedAt } = await payload.findByID({ collection: 'watches', id: watch })
    const saved = await payload.update({ collection: 'watches', id: watch, data: { title: 'One', holdReasons: ['second in the alphabet', 'a first'] } })
    expect(saved.updatedAt).not.toBe(updatedAt)
    expect(compareListings(before, await readListing(client))).toEqual([])
  })

  it('shows a changed field, a changed list and a photo taken down', async () => {
    const before = await readListing(client)
    await payload.update({ collection: 'watches', id: watch, data: { title: 'Changed', holdReasons: ['a first'] } })
    await payload.db.updateOne({ collection: 'images', id: photo, data: { permission: 'removed_on_request' } })
    expect(compareListings(before, await readListing(client))).toEqual([
      `watches ${watch} (li-one): title, watches_texts differ`,
      `images ${photo}: permission differ`,
    ])
  })
})
