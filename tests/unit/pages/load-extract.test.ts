import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { loadExtract, loadExtractCommand, readExtract, type Extract } from '../../e2e/pages/load-extract'

// A-2.12: the script that puts Person B's extract into Person A's own test database. Everything here is made up.

function store(refuse: (collection: string, data: Record<string, unknown>) => boolean = () => false) {
  const rows: Record<string, Record<string, unknown>[]> = {}
  let id = 0
  const of = (collection: string) => (rows[collection] ??= [])
  return {
    rows,
    of,
    find: vi.fn(async ({ collection, where }: { collection: string; where?: Record<string, { equals: unknown }> }) => ({
      docs: of(collection).filter((row) => Object.entries(where ?? {}).every(([k, v]) => row[k] === v.equals)),
    })),
    create: vi.fn(async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      if (refuse(collection, data)) throw Object.assign(new Error('the link is not a picture'), { status: 400 })
      const doc = { id: ++id, ...data }
      of(collection).push(doc)
      return doc
    }),
  }
}

const extract: Extract = {
  brands: [{ id: 90, handle: 'sample-atelier', sourceHandle: 'sample', name: 'Sample Atelier', country: 'Switzerland', status: 'draft' }],
  watches: [
    { id: 7, handle: 'sa-one', brand: 'sample-atelier', watchCollection: 'Grand Heritage', title: 'One', everActive: true, status: 'draft' },
    { handle: 'sa-two', brand: 'sample-atelier', watchCollection: 'Grand Heritage', title: 'Two' },
    { handle: 'orphan', brand: 'no-such-brand', title: 'Three' },
  ],
  images: [
    { watch: 'sa-one', url: 'https://cdn.shopify.com/s/files/one.jpg', credit: 'Sample', permission: 'public_credited' },
    { watch: 'sa-two', url: 'https://cdn.shopify.com/s/files/bad.jpg' },
  ],
  notes: [{ watch: 'sa-one', lowUsd: 1000, highUsd: 2000, date: '2026-12-01', basis: 'mixed' }],
}
const owner = { id: 1, role: 'owner' }
const activate = () => vi.fn(async () => ({ ok: true as const, activated: [1, 2], refused: [] }))

describe('loading the extract', () => {
  it('creates brands, collections, watches, photos and notes, then activates each brand', async () => {
    const payload = store((collection, data) => collection === 'images' && String(data.url).endsWith('bad.jpg'))
    const activated = activate()
    const report = await loadExtract(payload, extract, owner, activated)

    expect(payload.of('watch-collections')).toHaveLength(1)
    expect(payload.of('watch-collections')[0].handle).toBe('sample-grand-heritage')
    const [one] = payload.of('watches')
    expect(one).toMatchObject({ handle: 'sa-one', brand: payload.of('brands')[0].id, watchCollection: payload.of('watch-collections')[0].id })
    expect(one).not.toHaveProperty('everActive')
    expect(one).not.toHaveProperty('status')
    expect(payload.of('images')[0]).toMatchObject({ watch: one.id, brand: payload.of('brands')[0].id, permission: 'public_credited' })
    expect(payload.of('market-notes')[0]).toMatchObject({ watch: one.id, lowUsd: 1000 })
    expect(report).toMatchObject({ brands: 1, watches: 2, photos: 1, notes: 1, activated: 2 })
    expect(report.problems).toEqual([
      'watch orphan: the extract holds no brand no-such-brand',
      'photo of sa-two: the link is not a picture',
    ])
    expect(activated).toHaveBeenCalledTimes(1)
    expect(activated).toHaveBeenCalledWith(payload, payload.of('brands')[0].id, owner)
  })

  it('creates nothing twice', async () => {
    const payload = store()
    await loadExtract(payload, extract, owner, activate())
    const again = await loadExtract(payload, extract, owner, activate())
    expect(again).toMatchObject({ brands: 0, watches: 0, photos: 0, notes: 0 })
  })

  const folder = mkdtempSync(join(tmpdir(), 'zi-extract-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  it('reads the four files and names the one that is missing', () => {
    for (const name of ['brands', 'watches', 'images']) writeFileSync(join(folder, `${name}.jsonl`), '{"handle":"a"}\n\n')
    expect(() => readExtract(folder)).toThrow(/market-notes\.jsonl/)
    writeFileSync(join(folder, 'market-notes.jsonl'), '')
    expect(readExtract(folder).brands).toEqual([{ handle: 'a' }])
  })
})

describe('the command writes to the test database only', () => {
  const testEnv = {
    DATABASE_URL: 'postgres://zi_app:made-up@127.0.0.1:5432/zi_dev',
    DATABASE_URL_TEST: 'postgres://zi_test_user:made-up@127.0.0.1:5432/zi_test',
    ZI_TEST_DB_NAME: 'zi_test',
  }
  const run = async (env: Record<string, string>, checkLive = vi.fn(async () => {})) => {
    const said: string[] = []
    const env_ = { ...env }
    const open = vi.fn(async (database: string) => {
      said.push(database === testEnv.DATABASE_URL_TEST ? 'opened the test database' : 'opened another database')
      return store() as never
    })
    const code = await loadExtractCommand(['--dir', 'no-such-folder'], env_, { open, checkLive, log: (line) => said.push(line) })
    return { code, said: said.join('\n'), open, checkLive }
  }

  it('refuses without the test database settings, and opens nothing', async () => {
    const { code, open, said } = await run({ DATABASE_URL: testEnv.DATABASE_URL })
    expect(code).toBe(1)
    expect(open).not.toHaveBeenCalled()
    expect(said).toContain('DATABASE_URL_TEST')
  })

  it('refuses when the database does not prove it is the test one', async () => {
    const { code, open } = await run(testEnv, vi.fn(async () => { throw new Error('no marker') }))
    expect(code).toBe(1)
    expect(open).not.toHaveBeenCalled()
  })

  it('refuses a folder that cannot be read before opening anything', async () => {
    const { code, open } = await run(testEnv)
    expect(code).toBe(1)
    expect(open).not.toHaveBeenCalled()
  })
})
