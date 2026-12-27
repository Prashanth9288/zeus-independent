import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import { EXTRACT_FIELDS, extractFolder, readExtract, writeExtract } from '../../scripts/extract-loaded-rows'

// B-1.12 on the test database, with made-up rows: the extract's SQL reads the real table layout (Payload's hasMany text
// rows included), on a read-only session, and writes only the listed fields. Test values for the disposable test
// database only. Shopify is faked: the photos' link-check hook makes one HEAD request per photo, answered here, so no
// test touches the network.
const fakeShopify = async (input: unknown, init?: RequestInit): Promise<Response> => {
  if (init?.method !== 'HEAD' || !String(input).startsWith('https://cdn.shopify.com/s/files/1/x112-')) {
    throw new Error('a test must not make any other request')
  }
  return new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })
}
const payload = await getPayload({ config })
const HOLD = 'description quotes a price not yet checked'
const OWNER_EMAIL = 'owner-extract@example.test'
let client: pg.Client
const root = mkdtempSync(path.join(os.tmpdir(), 'zi-extract-int-'))

const counts = async () =>
  (
    await client.query<{ brands: string; watches: string; images: string; notes: string }>(
      `SELECT (SELECT count(*) FROM brands)::text AS brands, (SELECT count(*) FROM watches)::text AS watches,
              (SELECT count(*) FROM images)::text AS images, (SELECT count(*) FROM market_notes)::text AS notes`,
    )
  ).rows[0]

beforeAll(async () => {
  vi.stubGlobal('fetch', fakeShopify)
  // A shop folder set on this computer must not change what these tests see.
  vi.stubEnv('ZI_SHOP_FILES_PREFIX', '')
  const owner = await payload.create({ collection: 'users', data: { email: OWNER_EMAIL, password: 'long-enough-password-1', role: 'owner' } })
  const user = { ...(await payload.findByID({ collection: 'users', id: owner.id })), collection: 'users' as const }
  const brand = await payload.create({
    collection: 'brands',
    data: { handle: 'x112-atelier', sourceHandle: 'x112-atelier', name: 'X112 Atelier', shopifyVisibility: 'live', shopifySource: 'metaobject' } as Brand,
    user,
  })
  const collection = await payload.create({ collection: 'watch-collections', data: { brand: brand.id, name: 'Heritage Line', handle: 'x112-atelier-heritage-line' } })
  const one = await payload.create({
    collection: 'watches',
    data: {
      handle: 'x112-one', sourceHandle: 'x112-one-old', brand: brand.id, watchCollection: collection.id, title: 'X112 One',
      subtitle: 'Small seconds', reference: 'X1-01', editionType: 'limited', limitedTo: 50, caseDiameterMm: 40.5,
      caseMaterial: 'Steel', lastChecked: '2026-12-07', retailPriceUsd: 12000, retailCurrency: 'USD',
      retailSourceUrl: 'https://example.com/x112-one-price', sourceUrl: 'https://example.com/x112-one',
      shopifyVisibility: 'live', shopifySource: 'metaobject', holdReasons: [HOLD, 'a second made-up hold'], modelKey: 'x112--one',
    } as Watch,
    user,
  })
  await payload.create({
    collection: 'watches',
    data: { handle: 'x112-two', brand: brand.id, title: 'X112 Two', sourceUrl: 'https://example.com/x112-two', shopifyVisibility: 'hidden', shopifySource: 'theme_file' } as Watch,
    user,
  })
  for (const position of [1, 0]) {
    await payload.create({
      collection: 'images',
      data: {
        watch: one.id, brand: brand.id, url: `https://cdn.shopify.com/s/files/1/x112-${position}.jpg`, position,
        permission: 'not_cleared', alt: `Front ${position}`, credit: 'Example photographer', sourceUrl: 'https://example.com/photo',
      },
      user,
    })
  }
  await payload.create({
    collection: 'market-notes',
    data: {
      watch: one.id, lowUsd: 9000, highUsd: 11000, date: '2026-12-01', basis: 'dealer_listings', dataPoints: 4,
      sources: ['https://example.com/listing-1', 'https://example.com/listing-2'],
    },
    user,
  })
  client = new pg.Client({ connectionString: process.env.DATABASE_URL, options: '-c default_transaction_read_only=on' })
  await client.connect()
})

afterAll(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await client?.end()
  rmSync(root, { recursive: true, force: true })
})

describe('the extract of the loaded rows on the test database', () => {
  it('reads every loaded row with exactly the listed fields, and writes nothing to the database', async () => {
    const before = await counts()
    const extract = await readExtract(client)
    expect(await counts()).toEqual(before)

    expect(extract.brands.find((row) => row.handle === 'x112-atelier')).toEqual({
      handle: 'x112-atelier', sourceHandle: 'x112-atelier', name: 'X112 Atelier', status: 'draft', shopifyVisibility: 'live',
    })
    const one = extract.watches.find((row) => row.handle === 'x112-one')!
    expect(Object.keys(one)).toEqual(EXTRACT_FIELDS.watches)
    expect(one).toMatchObject({
      sourceHandle: 'x112-one-old', brand: 'x112-atelier', watchCollection: 'Heritage Line', title: 'X112 One', subtitle: 'Small seconds',
      reference: 'X1-01', editionType: 'limited', limitedTo: 50, caseDiameterMm: 40.5, caseMaterial: 'Steel', retailPriceUsd: 12000,
      retailCurrency: 'USD', retailSourceUrl: 'https://example.com/x112-one-price', sourceUrl: 'https://example.com/x112-one',
      status: 'draft', shopifyVisibility: 'live', shopifySource: 'metaobject', holdReasons: [HOLD, 'a second made-up hold'],
      productionStatus: 'not_confirmed', audience: 'unspecified',
    })
    expect(String(one.lastChecked).slice(0, 10)).toBe('2026-12-07')
    expect(extract.watches.find((row) => row.handle === 'x112-two')).toMatchObject({
      sourceHandle: null, watchCollection: null, holdReasons: [], shopifyVisibility: 'hidden', shopifySource: 'theme_file', retailPriceUsd: null,
    })
    expect(extract.images.filter((row) => row.watch === 'x112-one').map((row) => [row.position, row.alt])).toEqual([[0, 'Front 0'], [1, 'Front 1']])
    expect(extract.images[0]).toMatchObject({ credit: 'Example photographer', sourceUrl: 'https://example.com/photo', permission: 'not_cleared' })
    const note = extract['market-notes'].find((row) => row.watch === 'x112-one')!
    expect(note).toMatchObject({ lowUsd: 9000, highUsd: 11000, basis: 'dealer_listings', sources: ['https://example.com/listing-1', 'https://example.com/listing-2'] })
    expect(String(note.date).slice(0, 10)).toBe('2026-12-01')
    expect(Object.keys(note)).toEqual(EXTRACT_FIELDS['market-notes'])

    const text = JSON.stringify(extract)
    expect(text).not.toContain(OWNER_EMAIL)
    expect(text).not.toContain('x112--one')
  })

  it('writes the four files and sha256.txt, every line with exactly the listed fields', async () => {
    const folder = extractFolder(null, root, new Date('2026-12-27T10:00:00.000Z'))
    const written = writeExtract(folder, await readExtract(client))
    expect(written.watches).toBeGreaterThanOrEqual(2)
    expect(readdirSync(folder).sort()).toEqual(['brands.jsonl', 'images.jsonl', 'market-notes.jsonl', 'sha256.txt', 'watches.jsonl'])
    for (const line of readFileSync(path.join(folder, 'watches.jsonl'), 'utf8').trim().split('\n')) {
      expect(Object.keys(JSON.parse(line))).toEqual(EXTRACT_FIELDS.watches)
    }
    expect(readFileSync(path.join(folder, 'watches.jsonl'), 'utf8')).not.toContain(OWNER_EMAIL)
  })

  it('reads on a session that refuses any write', async () => {
    await expect(client.query(`UPDATE watches SET title = 'changed' WHERE handle = 'x112-one'`)).rejects.toThrow(/read-only/)
  })
})
