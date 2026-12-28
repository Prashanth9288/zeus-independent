import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  calledByPayloadRun,
  EXTRACT_FIELDS,
  EXTRACT_FILES,
  extractFolder,
  parseOptions,
  readExtract,
  runsDirectly,
  scriptArguments,
  SQL,
  writeExtract,
  type SqlClient,
} from '../../scripts/extract-loaded-rows'
import { OWNER_PRESENT_SWITCH } from '@/lib/source-database'

// B-1.12: the read-only extract of the loaded rows that goes to Person A (from-B folder). The field list is fixed once,
// in team/contracts/data-model.md under "Extract of loaded rows"; this test pins it and proves nothing else is written.

const GUIDE_WATCH_SPECS = [
  'caseMaterial', 'caseDiameterMm', 'caseDiameterText', 'caseText', 'thicknessMm', 'dialColour', 'strap', 'movement',
  'calibre', 'powerReserveH', 'waterResistanceM', 'complications', 'limitedTo', 'yearIntroduced', 'yearDiscontinued',
  'yearText', 'description',
]
const EXPECTED = {
  brands: ['handle', 'sourceHandle', 'name', 'status', 'shopifyVisibility'],
  watches: [
    'handle', 'sourceHandle', 'brand', 'title', 'reference', 'watchCollection', ...GUIDE_WATCH_SPECS, 'sourceUrl', 'status',
    'shopifyVisibility', 'holdReasons',
    // The owner's ruling of 27 Dec 2026: the fields Person A's merged spot check (A-1.15) and 301 list (A-3.3) read.
    'subtitle', 'editionType', 'productionStatus', 'audience', 'lastChecked', 'shopifySource', 'retailPriceUsd',
    'retailPriceOriginal', 'retailCurrency', 'retailPriceAsOfText', 'retailSourceUrl',
  ],
  images: ['watch', 'url', 'position', 'alt', 'credit', 'sourceUrl', 'permission'],
  'market-notes': ['watch', 'lowUsd', 'highUsd', 'date', 'basis', 'sources'],
}

/** A made-up database: every row also carries columns that must never reach the extract. */
const SECRET_COLUMNS = {
  id: 999,
  password: 'hunter2-made-up',
  hash: 'made-up-hash',
  salt: 'made-up-salt',
  api_key: 'made-up-key',
  email: 'someone@example.test',
  import_hash: 'h',
  model_key: 'mk',
  percent_claim_percent: '30',
  under_retail: true,
}

function fakeDatabase() {
  const statements: string[] = []
  const rows: Record<string, Record<string, unknown>[]> = {
    [SQL.brands]: [
      { ...SECRET_COLUMNS, handle: 'atelier-nord', source_handle: 'atelier-nord', name: 'Atelier Nord', status: 'draft', shopify_visibility: 'live' },
    ],
    [SQL.watches]: [
      {
        ...SECRET_COLUMNS,
        row_id: 7,
        handle: 'nord-one',
        source_handle: 'nord-one-old',
        brand: 'atelier-nord',
        watch_collection: 'Heritage',
        title: 'Nord One',
        reference: 'N1-0001',
        case_diameter_mm: '40.5',
        limited_to: '50',
        last_checked: new Date('2026-12-07T00:00:00.000Z'),
        retail_price_usd: '12000',
        retail_source_url: 'https://example.test/nord-one',
        source_url: 'https://example.test/nord',
        status: 'draft',
        shopify_visibility: 'live',
        shopify_source: 'metaobject',
        edition_type: 'limited',
      },
      { ...SECRET_COLUMNS, row_id: 8, handle: 'nord-two', source_handle: null, brand: 'atelier-nord', title: 'Nord Two', subtitle: '', status: 'draft' },
    ],
    [SQL.holds]: [
      { parent_id: 7, text: 'description quotes a price not yet checked' },
      { parent_id: 999, text: 'a hold of a watch that is not there' },
    ],
    [SQL.images]: [
      { ...SECRET_COLUMNS, watch: 'nord-one', url: 'https://cdn.example.test/1.jpg', position: '0', alt: 'Front', credit: 'Atelier Nord', source_url: 'https://example.test/p', permission: 'not_cleared', fill_frame: true },
    ],
    [SQL.notes]: [
      { ...SECRET_COLUMNS, row_id: 3, watch: 'nord-one', low_usd: '9000', high_usd: '11000', date: new Date('2026-12-01T00:00:00.000Z'), basis: 'dealer_listings', data_points: '4' },
    ],
    [SQL.sources]: [{ parent_id: 3, text: 'https://example.test/listing-1' }, { parent_id: 3, text: 'https://example.test/listing-2' }],
  }
  const client: SqlClient = {
    async query(sql: string) {
      statements.push(sql)
      return { rows: rows[sql] ?? [] }
    },
  }
  return { client, statements }
}

describe('the field list', () => {
  it('is exactly the list fixed in the contract, in this order', () => {
    expect(EXTRACT_FIELDS).toEqual(EXPECTED)
    expect(EXTRACT_FILES).toEqual({ brands: 'brands.jsonl', watches: 'watches.jsonl', images: 'images.jsonl', 'market-notes': 'market-notes.jsonl' })
  })

  it('matches team/contracts/data-model.md, section "Extract of loaded rows"', () => {
    const contract = readFileSync(path.resolve('team/contracts/data-model.md'), 'utf8')
    const section = contract.split('## Extract of loaded rows')[1]?.split('\n## ')[0]
    expect(section, 'the contract has no "Extract of loaded rows" section').toBeTruthy()
    for (const [table, fields] of Object.entries(EXPECTED)) {
      const line = section!.split('\n').find((row) => row.startsWith(`| \`${EXTRACT_FILES[table as keyof typeof EXTRACT_FILES]}\``))
      expect(line, `no row for ${table}`).toBeTruthy()
      const named = [...line!.split('|')[2]!.matchAll(/`([A-Za-z]+)`/g)].map((match) => match[1])
      expect(named).toEqual(fields)
    }
  })

  it('has no selling price, no user, password, key or hidden owner field', () => {
    const all = Object.values(EXTRACT_FIELDS).flat()
    for (const name of all) {
      expect(name).not.toMatch(/password|hash|salt|key|token|secret|email|user|sellingPrice|^price$|percentClaim|underRetail|importHash/i)
    }
  })
})

describe('the SQL', () => {
  it('reads only the catalogue tables, by named columns, never *', () => {
    const allowed = new Set(['brands', 'watches', 'watch_collections', 'watches_texts', 'images', 'market_notes', 'market_notes_texts'])
    for (const statement of Object.values(SQL)) {
      expect(statement).not.toMatch(/\*/)
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|COPY)\b/i)
      const tables = [...statement.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)].map((match) => match[1]!)
      expect(tables.length).toBeGreaterThan(0)
      for (const table of tables) expect(allowed.has(table), `${table} is not a catalogue table`).toBe(true)
      expect(statement).not.toMatch(/\busers\b|payload_|password|hash|api_key/i)
    }
  })

  it('selects nothing beyond the listed fields (and the id used to join the hasMany rows)', () => {
    const snake = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
    const aliases = (sql: string) => [...sql.split(/\bFROM\b/)[0]!.matchAll(/\bAS ([a-z_]+)/g)].map((match) => match[1])
    const listed = (table: keyof typeof EXPECTED) => EXPECTED[table].filter((f) => f !== 'holdReasons' && f !== 'sources').map(snake)
    expect(aliases(SQL.brands)).toEqual(listed('brands'))
    expect(aliases(SQL.watches)).toEqual(['row_id', ...listed('watches')])
    expect(aliases(SQL.images)).toEqual(listed('images'))
    expect(aliases(SQL.notes)).toEqual(['row_id', ...listed('market-notes')])
    // Every selected expression is named, so nothing unnamed can slip in between.
    for (const sql of [SQL.brands, SQL.watches, SQL.images, SQL.notes]) {
      expect(sql.split(/\bFROM\b/)[0]!.trim().replace(/^SELECT /, '').split(', ').every((part) => / AS [a-z_]+$/.test(part))).toBe(true)
    }
    const selected = SQL.watches.split(/\bFROM\b/)[0]!
    expect(selected).not.toMatch(/import_hash|model_key|percent_claim|ever_active|import_run_id|imported_at|next_|no_data/)
  })
})

describe('readExtract', () => {
  it('runs inside one read-only transaction, then rolls back, and never writes', async () => {
    const { client, statements } = fakeDatabase()
    await readExtract(client)
    expect(statements[0]).toBe('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    expect(statements.at(-1)).toBe('ROLLBACK')
    for (const sql of statements) expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i)
  })

  it('rolls back even when a read fails', async () => {
    const statements: string[] = []
    const client: SqlClient = {
      async query(sql) {
        statements.push(sql)
        if (sql === SQL.watches) throw Object.assign(new Error('boom'), { code: '57014' })
        return { rows: [] }
      },
    }
    await expect(readExtract(client)).rejects.toThrow('boom')
    expect(statements.at(-1)).toBe('ROLLBACK')
  })

  it('gives every line exactly the listed fields, in order, and drops every other column', async () => {
    const { client } = fakeDatabase()
    const extract = await readExtract(client)
    for (const [table, lines] of Object.entries(extract)) {
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(Object.keys(line)).toEqual(EXPECTED[table as keyof typeof EXPECTED])
    }
    const text = JSON.stringify(extract)
    for (const value of ['hunter2-made-up', 'made-up-hash', 'made-up-salt', 'made-up-key', 'someone@example.test', '"mk"', '999']) {
      expect(text).not.toContain(value)
    }
  })

  it('names a watch by its brand handle and collection name, and a photo or note by its watch handle', async () => {
    const { client } = fakeDatabase()
    const extract = await readExtract(client)
    expect(extract.watches[0]).toMatchObject({
      handle: 'nord-one',
      sourceHandle: 'nord-one-old',
      brand: 'atelier-nord',
      watchCollection: 'Heritage',
      caseDiameterMm: 40.5,
      limitedTo: 50,
      lastChecked: '2026-12-07T00:00:00.000Z',
      retailPriceUsd: 12000,
      holdReasons: ['description quotes a price not yet checked'],
      editionType: 'limited',
    })
    expect(extract.watches[1]).toMatchObject({ handle: 'nord-two', sourceHandle: null, watchCollection: null, holdReasons: [], caseDiameterMm: null, subtitle: null })
    expect(extract.images[0]).toEqual({
      watch: 'nord-one', url: 'https://cdn.example.test/1.jpg', position: 0, alt: 'Front', credit: 'Atelier Nord', sourceUrl: 'https://example.test/p', permission: 'not_cleared',
    })
    expect(extract['market-notes'][0]).toEqual({
      watch: 'nord-one', lowUsd: 9000, highUsd: 11000, date: '2026-12-01T00:00:00.000Z', basis: 'dealer_listings',
      sources: ['https://example.test/listing-1', 'https://example.test/listing-2'],
    })
  })
})

describe('writeExtract', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'zi-extract-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('writes the four files and their SHA-256 list into a new folder, and nothing else', async () => {
    const { client } = fakeDatabase()
    const folder = extractFolder(null, root, new Date('2026-12-27T10:00:00.000Z'))
    const counts = writeExtract(folder, await readExtract(client))
    expect(counts).toEqual({ brands: 1, watches: 2, images: 1, 'market-notes': 1 })
    expect(readdirSync(folder).sort()).toEqual(['brands.jsonl', 'images.jsonl', 'market-notes.jsonl', 'sha256.txt', 'watches.jsonl'])
    expect(readdirSync(root)).toEqual(['data'])
    const lines = readFileSync(path.join(folder, 'watches.jsonl'), 'utf8').split('\n')
    expect(lines.at(-1)).toBe('')
    expect(lines.slice(0, -1).map((line) => Object.keys(JSON.parse(line)))).toEqual([EXPECTED.watches, EXPECTED.watches])
    const hashes = readFileSync(path.join(folder, 'sha256.txt'), 'utf8').trim().split('\n')
    expect(hashes.map((line) => line.split('  ')[1])).toEqual(['brands.jsonl', 'watches.jsonl', 'images.jsonl', 'market-notes.jsonl'])
    for (const line of hashes) {
      const [hash, name] = line.split('  ')
      expect(hash).toBe(createHash('sha256').update(readFileSync(path.join(folder, name!))).digest('hex'))
    }
  })

  it('leaves no folder at all when a write fails half way', () => {
    const folder = extractFolder(null, root, new Date('2026-12-27T10:00:00.000Z'))
    const broken = { brands: [{ handle: 'a' }], watches: [{ handle: 'b', bad: BigInt(1) }], images: [], 'market-notes': [] }
    expect(() => writeExtract(folder, broken)).toThrow()
    expect(readdirSync(path.dirname(folder))).toEqual([])
  })

  it('never writes into a folder that is already there', () => {
    const folder = extractFolder(null, root, new Date('2026-12-27T10:00:00.000Z'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(path.join(folder, 'brands.jsonl'), 'earlier\n')
    expect(() => writeExtract(folder, { brands: [], watches: [], images: [], 'market-notes': [] })).toThrow(/already there/)
    expect(readFileSync(path.join(folder, 'brands.jsonl'), 'utf8')).toBe('earlier\n')
  })
})

describe('extractFolder', () => {
  const root = path.resolve('/zi-root')
  const now = new Date('2026-12-27T10:00:00.000Z')

  it('names a dated folder inside data/extract/ by default', () => {
    expect(extractFolder(null, root, now)).toBe(path.join(root, 'data', 'extract', 'loaded-rows-2026-12-27T10-00-00-000Z'))
  })

  it('takes a plain name inside data/extract/ and refuses anywhere else', () => {
    expect(extractFolder('data/extract/b-1.12', root, now)).toBe(path.join(root, 'data', 'extract', 'b-1.12'))
    for (const out of ['data/extract', 'data/extract/../x', 'data/extract/a/b', 'src/x', path.resolve('/elsewhere/x'), 'data/extract/evil:x', 'x']) {
      expect(() => extractFolder(out, root, now), out).toThrow(/directly inside data\/extract/)
    }
  })
})

describe('parseOptions', () => {
  it('has no --apply and names an unknown argument by its position only', () => {
    expect(() => parseOptions(['--apply'])).toThrow(/argument 1 \(--apply\) is unknown.*there is no --apply/)
    const pasted = 'postgres://zi_app@db.example.com/zi_dev'
    expect(() => parseOptions([pasted])).toThrow(/argument 1 is unknown/)
    expect(() => parseOptions([pasted])).not.toThrow(/db\.example\.com/)
  })

  it('reads --out and the owner-only switch, each once', () => {
    expect(parseOptions([])).toEqual({ out: null, ownerPresent: false })
    expect(parseOptions(['--out', 'data/extract/x', OWNER_PRESENT_SWITCH])).toEqual({ out: 'data/extract/x', ownerPresent: true })
    expect(() => parseOptions(['--out'])).toThrow(/needs a folder name/)
    expect(() => parseOptions(['--out', 'a', '--out', 'b'])).toThrow(/only once/)
  })
})

describe('running it', () => {
  it('runs from pnpm tsx only, and takes only the arguments after the script', () => {
    const tsx = ['node', 'C:\\zi\\scripts\\extract-loaded-rows.ts', '--out', 'data/extract/x']
    expect(runsDirectly(tsx)).toBe(true)
    expect(scriptArguments(tsx)).toEqual(['--out', 'data/extract/x'])
    // A file filter of another tool (argv[2] or later) never starts it.
    expect(runsDirectly(['node', 'vitest.mjs', 'scripts/extract-loaded-rows.ts'])).toBe(false)
    expect(runsDirectly(['node', 'vitest.mjs', 'run', 'tests/unit/extract-loaded-rows.test.ts'])).toBe(false)
  })

  it('knows pnpm payload run, which drops the script path, --out and the owner switch, so it can refuse it', () => {
    // What Payload 3.95's `payload run` leaves in process.argv before it imports the script.
    expect(calledByPayloadRun(['node', 'C:\\zi\\node_modules\\payload\\bin.js'])).toBe(true)
    expect(calledByPayloadRun(['node', 'C:/zi/node_modules/payload/dist/bin/index.js'])).toBe(true)
    expect(calledByPayloadRun(['node', 'C:/zi/scripts/extract-loaded-rows.ts'])).toBe(false)
    expect(calledByPayloadRun(['node', 'vitest.mjs'])).toBe(false)
  })

  it('leaves no stray folder when only the path is computed', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'zi-extract-path-'))
    try {
      extractFolder(null, base, new Date())
      expect(existsSync(path.join(base, 'data'))).toBe(false)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
