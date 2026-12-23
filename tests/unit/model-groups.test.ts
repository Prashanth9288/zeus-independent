import { describe, expect, it } from 'vitest'

import {
  modelNameOf,
  proposeModelGroups,
  readWatchRows,
  renderReport,
  WATCH_ROWS_SQL,
  type WatchRow,
} from '@/server/migration/model-groups'

// B-2.13 (PRD PUB-6): a group is proposed only where the data proves it (same brand, same collection, same model
// name). Everything else is listed as unresolved for a person. Nothing is guessed and nothing is written.
let nextId = 1
const row = (handle: string, extra: Partial<WatchRow> = {}): WatchRow => ({
  id: nextId++,
  handle,
  status: 'draft',
  brandId: 1,
  brandHandle: 'atelier',
  collectionId: 10,
  collectionHandle: 'heritage',
  collectionBrandId: 1,
  title: 'Heritage Chronograph',
  reference: `REF-${handle}`,
  modelKey: null,
  ...extra,
})

describe('modelNameOf', () => {
  it('folds case and spaces only', () => {
    expect(modelNameOf('  Heritage   Chronograph ')).toBe('heritage chronograph')
    expect(modelNameOf('HERITAGE chronograph')).toBe('heritage chronograph')
  })

  it('keeps every word and mark: no fuzzy matching', () => {
    expect(modelNameOf('Heritage Chronograph 42')).not.toBe(modelNameOf('Heritage Chronograph'))
    expect(modelNameOf('Heritage-Chronograph')).not.toBe(modelNameOf('Heritage Chronograph'))
  })

  it('gives nothing for an empty title', () => {
    expect(modelNameOf('   ')).toBeNull()
    expect(modelNameOf(null)).toBeNull()
  })
})

describe('proposeModelGroups', () => {
  it('groups watches of one brand, one collection and one model name', () => {
    const result = proposeModelGroups([row('a'), row('b', { title: 'heritage  CHRONOGRAPH' }), row('c', { title: 'Other' })])
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0]).toMatchObject({
      proposedKey: 'heritage--heritage-chronograph',
      brandHandle: 'atelier',
      collectionHandle: 'heritage',
      modelName: 'heritage chronograph',
      needsAttention: [],
    })
    expect(result.groups[0].watches.map((w) => w.handle)).toEqual(['a', 'b'])
    expect(result.unresolved).toEqual([{ handle: 'c', reason: 'no other watch of this brand, collection and model name' }])
  })

  it('never groups across brands, even with the same collection id and title', () => {
    const result = proposeModelGroups([row('a'), row('b', { brandId: 2, brandHandle: 'maison', collectionBrandId: 1 })])
    expect(result.groups).toHaveLength(0)
    expect(result.unresolved.map((u) => u.handle).sort()).toEqual(['a', 'b'])
  })

  it('never groups across collections', () => {
    const result = proposeModelGroups([row('a'), row('b', { collectionId: 11, collectionHandle: 'sport' })])
    expect(result.groups).toHaveLength(0)
    expect(result.unresolved.map((u) => u.reason)).toEqual([
      'no other watch of this brand, collection and model name',
      'no other watch of this brand, collection and model name',
    ])
  })

  it('lists a watch without a collection as unresolved: the model cannot be proven', () => {
    const result = proposeModelGroups([row('a', { collectionId: null, collectionHandle: null, collectionBrandId: null }), row('b', { collectionId: null, collectionHandle: null, collectionBrandId: null })])
    expect(result.groups).toHaveLength(0)
    expect(result.unresolved).toEqual([
      { handle: 'a', reason: 'no collection' },
      { handle: 'b', reason: 'no collection' },
    ])
  })

  it('lists a watch whose collection belongs to another brand as unresolved', () => {
    const result = proposeModelGroups([row('a', { collectionBrandId: 2 }), row('b', { collectionBrandId: 2 })])
    expect(result.groups).toHaveLength(0)
    expect(result.unresolved[0]).toEqual({ handle: 'a', reason: 'its collection belongs to another brand' })
  })

  it('lists a watch with an empty title as unresolved', () => {
    const result = proposeModelGroups([row('a', { title: ' ' }), row('b', { title: '' })])
    expect(result.unresolved).toEqual([
      { handle: 'a', reason: 'no model name (empty title)' },
      { handle: 'b', reason: 'no model name (empty title)' },
    ])
  })

  it('flags a group whose watches already carry different modelKeys', () => {
    const result = proposeModelGroups([row('a', { modelKey: 'k1' }), row('b', { modelKey: 'k2' }), row('c')])
    expect(result.groups[0].existingKeys).toEqual(['k1', 'k2'])
    expect(result.groups[0].needsAttention).toContain('its watches already carry different modelKeys: k1, k2')
  })

  it('flags an existing modelKey that is also used outside the group', () => {
    const result = proposeModelGroups([row('a', { modelKey: 'k1' }), row('b'), row('x', { title: 'Other', modelKey: 'k1' })])
    expect(result.groups[0].needsAttention).toContain('modelKey k1 is also set on a watch outside this group: x')
  })

  it('flags two watches with one reference, and a watch without a reference', () => {
    const result = proposeModelGroups([row('a', { reference: 'R1' }), row('b', { reference: ' r1 ' }), row('c', { reference: null })])
    expect(result.groups[0].needsAttention).toEqual(['two or more watches share the reference r1', 'a watch has no reference to tell it apart: c'])
  })

  it('flags two groups whose proposed keys would be the same', () => {
    const result = proposeModelGroups([row('a'), row('b'), row('c', { title: 'Heritage-Chronograph' }), row('d', { title: 'Heritage-Chronograph' })])
    expect(result.groups).toHaveLength(2)
    for (const group of result.groups) expect(group.needsAttention).toContain('another group would get the same proposed key')
  })

  it('flags a proposed key that a watch outside the group already carries', () => {
    const result = proposeModelGroups([row('a'), row('b'), row('x', { title: 'Other', modelKey: 'heritage--heritage-chronograph' })])
    expect(result.groups[0].needsAttention).toContain('the proposed key is already set on a watch outside this group: x')
  })

  it('does not flag a group whose watches already carry the proposed key', () => {
    const key = 'heritage--heritage-chronograph'
    const result = proposeModelGroups([row('a', { modelKey: key }), row('b', { modelKey: key })])
    expect(result.groups[0]).toMatchObject({ existingKeys: [key], needsAttention: [], alreadyApproved: true })
    expect(result.counts.alreadyApproved).toBe(1)
  })

  it('counts a group as approved when every watch carries one key typed by hand, used nowhere else', () => {
    const result = proposeModelGroups([row('a', { modelKey: 'HC-1' }), row('b', { modelKey: 'HC-1' })])
    expect(result.groups[0]).toMatchObject({ alreadyApproved: true, needsAttention: [] })
    const shared = proposeModelGroups([row('a', { modelKey: 'HC-1' }), row('b', { modelKey: 'HC-1' }), row('x', { title: 'Other', modelKey: 'HC-1' })])
    expect(shared.groups[0].alreadyApproved).toBe(false)
    const partly = proposeModelGroups([row('a', { modelKey: 'HC-1' }), row('b')])
    expect(partly.groups[0].alreadyApproved).toBe(false)
  })

  it('lists a model name with no letter or digit as unresolved: it gives no key', () => {
    const result = proposeModelGroups([row('a', { title: '★ ☆' }), row('b', { title: '★ ☆' })])
    expect(result.groups).toHaveLength(0)
    expect(result.unresolved[0]).toEqual({ handle: 'a', reason: 'its model name has no letter or digit to make a key from' })
  })

  it('makes a key from letters and digits only', () => {
    const result = proposeModelGroups([row('a', { title: 'Ça & Là: No. 5' }), row('b', { title: 'ça & là: no. 5' })])
    expect(result.groups[0].proposedKey).toMatch(/^[a-z0-9-]+$/)
    expect(result.groups[0].proposedKey).toBe('heritage--ca-la-no-5')
  })

  it('counts every watch exactly once', () => {
    const rows = [row('a'), row('b'), row('c', { title: 'Other' }), row('d', { collectionId: null, collectionHandle: null, collectionBrandId: null })]
    const result = proposeModelGroups(rows)
    expect(result.counts).toEqual({ watches: 4, grouped: 2, groups: 1, alreadyApproved: 0, needsAttention: 0, unresolved: 2 })
  })

  it('changes nothing in the rows it is given', () => {
    const rows = [row('a'), row('b')]
    const copy = structuredClone(rows)
    proposeModelGroups(rows)
    expect(rows).toEqual(copy)
  })
})

describe('readWatchRows', () => {
  it('reads with one SELECT inside a read-only transaction and nothing else', async () => {
    const sent: string[] = []
    const client = {
      query: async (sql: string) => {
        sent.push(sql)
        return { rows: sql === WATCH_ROWS_SQL ? [{ id: 1, handle: 'a', status: 'draft', brand_id: 1, brand_handle: 'atelier', collection_id: 10, collection_handle: 'heritage', collection_brand_id: 1, title: 'T', reference: 'R', model_key: null }] : [] }
      },
    }
    const rows = await readWatchRows(client)
    expect(sent).toEqual(['BEGIN TRANSACTION READ ONLY', WATCH_ROWS_SQL, 'ROLLBACK'])
    expect(rows).toEqual([{ id: 1, handle: 'a', status: 'draft', brandId: 1, brandHandle: 'atelier', collectionId: 10, collectionHandle: 'heritage', collectionBrandId: 1, title: 'T', reference: 'R', modelKey: null }])
  })

  it('ends the read-only transaction when the read fails', async () => {
    const sent: string[] = []
    const client = {
      query: async (sql: string) => {
        sent.push(sql)
        if (sql === WATCH_ROWS_SQL) throw new Error('boom')
        return { rows: [] }
      },
    }
    await expect(readWatchRows(client)).rejects.toThrow('boom')
    expect(sent.at(-1)).toBe('ROLLBACK')
  })

  it('reports the read error, not a failed ROLLBACK after it', async () => {
    const client = {
      query: async (sql: string) => {
        if (sql === WATCH_ROWS_SQL) throw new Error('read failed')
        if (sql === 'ROLLBACK') throw new Error('rollback failed')
        return { rows: [] }
      },
    }
    await expect(readWatchRows(client)).rejects.toThrow('read failed')
  })

  it('selects only and names no table it could change', () => {
    expect(WATCH_ROWS_SQL.trim()).toMatch(/^SELECT /)
    expect(WATCH_ROWS_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT)\b/i)
    expect(WATCH_ROWS_SQL).not.toMatch(/users|hash|salt|api_key/i)
  })
})

describe('renderReport', () => {
  it('lists the counts, each group with its proposed key and every unresolved watch', () => {
    const result = proposeModelGroups([row('a'), row('b'), row('c', { title: 'Other' })])
    const report = renderReport(result, { generatedAt: '2026-12-22T10:00:00.000Z', database: 'local' })
    expect(report).toContain('Proposal only: nothing was written to the database.')
    expect(report).toContain('| Watches read | 3 |')
    expect(report).toContain('heritage--heritage-chronograph')
    expect(report).toContain('| a | REF-a | draft |  |')
    expect(report).toContain('| c | no other watch of this brand, collection and model name |')
  })

  it('escapes a | in a title so the table keeps its columns', () => {
    const result = proposeModelGroups([row('a', { title: 'A | B' }), row('b', { title: 'a | b' })])
    expect(renderReport(result, { generatedAt: 'x', database: 'local' })).toContain('a \\| b')
  })

  it('keeps a scraped title from adding a line, a link, an image or HTML to the report', () => {
    const title = 'A\r![x](https://example.com/b) <img> \\| [y](z)'
    const result = proposeModelGroups([row('a', { title }), row('b', { title })])
    const report = renderReport(result, { generatedAt: 'x', database: 'local' })
    const line = report.split('\n').find((l) => l.startsWith('Brand '))!
    expect(line).toContain('\\!\\[x\\]\\(https://example.com/b\\)')
    expect(line).toContain('\\<img\\>')
    expect(line).toContain('\\\\\\|')
    expect(line).not.toMatch(/\r/)
  })
})
