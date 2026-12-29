import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'

// B-1.5 (plan v2 Task 9, slice 9.4): who may read and write the pipeline and staff tables (the tests the plan leaves
// out), the import-run status values (contract C10) and the import preview's path (contract C8). Leads hold names
// and contact details: personal data, owner and sales only. Test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
type Name = 'owner' | 'editor' | 'sales' | 'system'
const people = {} as Record<Name, Actor>
const refused = (error: unknown) => (error instanceof Error ? error.message : String(error))
const tried = (attempt: Promise<unknown>) => attempt.then(() => 'allowed', refused)
const NOT_PERMITTED = /not allowed|not found|forbidden/i
let watchId: number
let brandId: number

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales', 'system'] as const) {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-p@example.test`, password: PASSWORD, role } })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'pipeline-brand', name: 'Sample Atelier' } as Brand })).id
  watchId = (
    await payload.create({ collection: 'watches', data: { handle: 'pipeline-watch', brand: brandId, title: 'Sample Piece' } as Watch })
  ).id
})

const samples = {
  'market-notes': () => ({ watch: watchId, lowUsd: 100, highUsd: 200, date: '2026-12-02', basis: 'mixed', sources: ['https://example.com/m'] }),
  'value-history': () => ({ watch: watchId, year: 2024, usd: 150, source: 'https://example.com/v' }),
  facts: () => ({ brand: brandId, statement: 'A claim', sourceUrl: 'https://example.com/f' }),
  leads: () => ({ type: 'enquiry', code: 'ZI-pipeline-watch', watch: watchId, brand: brandId, name: 'Test Person', contact: '+910000000000' }),
  'price-points': () => ({ watch: watchId, kind: 'dealer_listing', amountUsd: 1000, date: '2026-12-02', sourceUrl: 'https://example.com/p' }),
  'fx-rates': () => ({ currency: 'EUR', date: '2026-12-02', perUsd: 0.92, source: 'https://example.com/fx' }),
  'import-runs': () => ({ brand: brandId, startedAt: '2026-12-02T10:00:00.000Z', status: 'running' }),
  sources: () => ({ name: `Source ${Math.random()}`, url: 'https://example.com/s', dailyLimit: 40 }),
} as const
type Table = keyof typeof samples
const create = (collection: Table, user?: Actor) =>
  payload.create({ collection, data: samples[collection]() as never, ...(user ? { user, overrideAccess: false } : {}) })

// [read, create/update] per role; delete is checked separately.
const RULES: Record<Table, Record<Name, [boolean, boolean]>> = {
  'market-notes': { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, true] },
  'value-history': { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, true] },
  facts: { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, true] },
  leads: { owner: [true, true], editor: [false, false], sales: [true, true], system: [false, false] },
  'price-points': { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, true] },
  'fx-rates': { owner: [true, true], editor: [true, false], sales: [true, false], system: [true, true] },
  'import-runs': { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, true] },
  sources: { owner: [true, true], editor: [true, true], sales: [true, false], system: [true, false] },
}

describe.each(Object.keys(RULES) as Table[])('%s', (table) => {
  it('nobody signed in reads it through the API', async () => {
    await create(table)
    expect(await tried(payload.find({ collection: table, overrideAccess: false }))).toMatch(NOT_PERMITTED)
  })
  it.each(['owner', 'editor', 'sales', 'system'] as const)('%s: read and write as the table says', async (name) => {
    const [read, write] = RULES[table][name]
    const readResult = await tried(payload.find({ collection: table, user: people[name], overrideAccess: false }))
    expect(readResult).toBe(read ? 'allowed' : readResult)
    if (!read) expect(readResult).toMatch(NOT_PERMITTED)
    const created = await tried(create(table, people[name]))
    if (write) expect(created).toBe('allowed')
    else expect(created).toMatch(NOT_PERMITTED)
    const existing = await create(table)
    const updated = await tried(
      payload.update({ collection: table, id: existing.id, data: {} as never, user: people[name], overrideAccess: false }),
    )
    if (write) expect(updated).toBe('allowed')
    else expect(updated).toMatch(NOT_PERMITTED)
  })
})

describe('deleting', () => {
  it('only the owner deletes a lead (personal data removed on request)', async () => {
    for (const name of ['editor', 'sales', 'system'] as const) {
      const lead = await create('leads')
      expect(await tried(payload.delete({ collection: 'leads', id: lead.id, user: people[name], overrideAccess: false }))).toMatch(NOT_PERMITTED)
    }
    const lead = await create('leads')
    expect(await tried(payload.delete({ collection: 'leads', id: lead.id, user: people.owner, overrideAccess: false }))).toBe('allowed')
  })
  it('nobody deletes an exchange rate (the history pages were priced from)', async () => {
    for (const name of ['owner', 'editor', 'sales', 'system'] as const) {
      const rate = await create('fx-rates')
      expect(await tried(payload.delete({ collection: 'fx-rates', id: rate.id, user: people[name], overrideAccess: false }))).toMatch(NOT_PERMITTED)
    }
  })
  it('only the owner and editors delete a source; the importer and sales cannot', async () => {
    for (const [name, allowed] of [['owner', true], ['editor', true], ['sales', false], ['system', false]] as const) {
      const source = await create('sources')
      const result = await tried(payload.delete({ collection: 'sources', id: source.id, user: people[name], overrideAccess: false }))
      if (allowed) expect(result).toBe('allowed')
      else expect(result).toMatch(NOT_PERMITTED)
    }
  })
  it('sales cannot delete evidence; the owner, editors and the importer can', async () => {
    for (const [name, allowed] of [['owner', true], ['editor', true], ['sales', false], ['system', true]] as const) {
      const point = await create('price-points')
      const result = await tried(payload.delete({ collection: 'price-points', id: point.id, user: people[name], overrideAccess: false }))
      if (allowed) expect(result).toBe('allowed')
      else expect(result).toMatch(NOT_PERMITTED)
    }
  })
  it('nobody deletes an import run (the record of what was loaded)', async () => {
    for (const name of ['owner', 'editor', 'sales', 'system'] as const) {
      const run = await create('import-runs')
      expect(await tried(payload.delete({ collection: 'import-runs', id: run.id, user: people[name], overrideAccess: false }))).toMatch(NOT_PERMITTED)
    }
  })
})

describe('import runs (contract C10)', () => {
  it('take exactly the seven status values', () => {
    const field = payload.collections['import-runs'].config.flattenedFields.find((f) => f.name === 'status')
    const values = field && 'options' in field ? field.options.map((o) => (typeof o === 'string' ? o : o.value)) : []
    expect(values).toEqual(['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied', 'rejected'])
  })
  it('refuse any other status', async () => {
    await expect(
      payload.create({ collection: 'import-runs', data: { brand: brandId, startedAt: '2026-12-02T10:00:00.000Z', status: 'done' as never } }),
    ).rejects.toThrow(/status/i)
  })
  it('show the import preview from its fixed path (contract C8)', () => {
    expect(JSON.stringify(payload.collections['import-runs'].config.fields)).toContain('/components/admin/ImportPreview#ImportPreview')
  })
})

describe('facts are ticked verified by a person, never by the importer', () => {
  // Plan v2: imported facts are all marked unverified; a person ticks verified after checking the source.
  it('the importer cannot tick verified, on create or on update', async () => {
    const fact = await payload.create({
      collection: 'facts',
      data: { ...samples.facts(), verified: true },
      user: people.system,
      overrideAccess: false,
    })
    expect((await payload.findByID({ collection: 'facts', id: fact.id })).verified).toBe(false)
    await payload.update({ collection: 'facts', id: fact.id, data: { verified: true }, user: people.system, overrideAccess: false })
    expect((await payload.findByID({ collection: 'facts', id: fact.id })).verified).toBe(false)
  })
  it.each(['owner', 'editor'] as const)('%s ticks verified after checking', async (name) => {
    const fact = await payload.create({ collection: 'facts', data: samples.facts() })
    await payload.update({ collection: 'facts', id: fact.id, data: { verified: true }, user: people[name], overrideAccess: false })
    expect((await payload.findByID({ collection: 'facts', id: fact.id })).verified).toBe(true)
  })
})

describe('the option values match the contract (the importers and B-2.2 write them exactly)', () => {
  const options = (slug: string, name: string) => {
    const field = payload.collections[slug as Table].config.flattenedFields.find((f) => f.name === name)
    return field && 'options' in field ? field.options.map((o) => (typeof o === 'string' ? o : o.value)) : []
  }
  it.each([
    ['market-notes', 'basis', ['brand_list_price', 'auction_results', 'dealer_listings', 'mixed']],
    ['market-notes', 'position', ['above', 'around', 'below']],
    ['market-notes', 'scope', ['reference', 'model']],
    ['price-points', 'kind', ['auction', 'dealer_listing', 'brand_list_price']],
    ['leads', 'type', ['enquiry', 'sell', 'quote']],
  ])('%s.%s', (slug, name, values) => {
    expect(options(slug, name)).toEqual(values)
  })
})

describe('document locking stays on for every B-1.5 table', () => {
  it.each(['market-notes', 'value-history', 'facts', 'price-points', 'sources', 'import-runs', 'leads', 'fx-rates'])('%s', (slug) => {
    expect(payload.collections[slug as Table].config.lockDocuments).not.toBe(false)
  })
})

describe('the field names match the contract', () => {
  const FIELDS: Record<string, string[]> = {
    'market-notes': ['watch', 'lowUsd', 'highUsd', 'date', 'basis', 'sources', 'dataPoints', 'position', 'scope'],
    'value-history': ['watch', 'year', 'usd', 'source'],
    facts: ['brand', 'watch', 'statement', 'sourceUrl', 'verified'],
    'price-points': ['watch', 'kind', 'amountUsd', 'date', 'sourceUrl'],
    'fx-rates': ['currency', 'date', 'perUsd', 'source'],
    sources: ['name', 'url', 'robotsNote', 'dailyLimit'],
    'import-runs': ['brand', 'source', 'startedAt', 'finishedAt', 'status', 'diff'],
    leads: ['type', 'code', 'watch', 'brand', 'page', 'country', 'currency', 'utmSource', 'name', 'contact', 'whatsapp', 'email', 'consentAt', 'consentWording', 'assignedTo'],
  }
  it.each(Object.keys(FIELDS))('%s has exactly the contract fields (the display-only preview is not a stored field)', (slug) => {
    const names = payload.collections[slug as Table].config.flattenedFields
      .map((f) => f.name)
      .filter((n) => !['id', 'createdAt', 'updatedAt'].includes(n))
    expect(names.sort()).toEqual([...FIELDS[slug]].sort())
  })
})
