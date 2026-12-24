import { describe, expect, it } from 'vitest'

import {
  parseOptions,
  removeRoleCheckData,
  ROLE_CHECK_EMAILS,
  ROLE_CHECK_HANDLE,
  type Store,
} from '../../scripts/remove-role-check-data'

// B-1.9: the one-off script that removes the role-check test data (two test users, the test watch and its test
// brand) from a database. It is a dry run unless --apply is given; only the hard-coded handle and the two hard-coded
// email addresses can ever match; it prints the counts before and after. Made-up rows only.
type Row = Record<string, unknown> & { id: number }
type Tables = { watches: Row[]; brands: Row[]; users: Row[]; images: Row[] }

const realData = (): Tables => ({
  brands: [
    { id: 1, handle: 'real-brand' },
    { id: 2, handle: ROLE_CHECK_HANDLE },
  ],
  watches: [
    { id: 10, handle: 'real-watch', brand: 1 },
    { id: 11, handle: ROLE_CHECK_HANDLE, brand: 2 },
  ],
  users: [
    { id: 100, email: 'owner@example.test', role: 'owner' },
    { id: 101, email: ROLE_CHECK_EMAILS[0], role: 'editor' },
    { id: 102, email: ROLE_CHECK_EMAILS[1], role: 'sales' },
  ],
  images: [{ id: 200, watch: 10, brand: 1 }],
})

type Where = Record<string, Record<string, unknown>>
const matches = (row: Row, where: Where): boolean =>
  Object.entries(where).every(([field, test]) => {
    if ('equals' in test) return row[field] === test.equals
    if ('in' in test) return (test.in as unknown[]).includes(row[field])
    if ('not_equals' in test) return row[field] !== test.not_equals
    throw new Error(`fake store: unsupported test ${JSON.stringify(test)}`)
  })

/** A stand-in for Payload's local API that keeps rows in memory and remembers every query and delete. */
function fakeStore(tables: Tables, override?: Partial<Store>) {
  const queries: { collection: string; where: unknown }[] = []
  const deleted: { collection: string; id: number | string }[] = []
  const flat = (where: unknown): Where => {
    const w = where as { and?: Where[] } & Where
    return w.and ? Object.assign({}, ...w.and) : w
  }
  const store: Store = {
    async find({ collection, where }) {
      queries.push({ collection, where })
      return { docs: tables[collection].filter((row) => matches(row, flat(where))) }
    },
    async count({ collection, where }) {
      if (where) queries.push({ collection, where })
      return { totalDocs: tables[collection].filter((row) => (where ? matches(row, flat(where)) : true)).length }
    },
    async delete({ collection, id }) {
      deleted.push({ collection, id })
      tables[collection] = tables[collection].filter((row) => row.id !== id)
      return {}
    },
    ...override,
  }
  return { store, queries, deleted, tables }
}

const quiet = () => {
  const lines: string[] = []
  return { log: (line: string) => lines.push(line), lines }
}

describe('parseOptions', () => {
  it('is a dry run unless --apply is given', () => {
    expect(parseOptions([])).toEqual({ apply: false })
    expect(parseOptions(['--apply'])).toEqual({ apply: true })
  })

  it.each([['12'], ['--id=12'], ['someone@example.com'], ['--email', 'someone@example.com'], ['--apply', '12'], ['--apply', '--apply'], ['--handle=real-watch']])(
    'refuses any other argument, so no other id or address can be named (%s)',
    (...args) => {
      expect(() => parseOptions(args)).toThrow(/only --apply/i)
    },
  )
})

describe('removeRoleCheckData', () => {
  it('a dry run lists exactly the test rows and deletes nothing', async () => {
    const { store, deleted } = fakeStore(realData())
    const { log, lines } = quiet()
    const result = await removeRoleCheckData(store, { apply: false }, log)
    expect(deleted).toEqual([])
    expect(result.removed).toEqual({ watches: [11], brands: [2], users: [101, 102] })
    expect(result.before).toEqual({ watches: 2, brands: 2, users: 3 })
    expect(result.after).toEqual(result.before)
    expect(lines.join('\n')).toMatch(/dry run/i)
  })

  it('--apply removes the test watch, then its test brand, then the two test users, and nothing else', async () => {
    const { store, deleted, tables } = fakeStore(realData())
    const result = await removeRoleCheckData(store, { apply: true }, quiet().log)
    expect(deleted).toEqual([
      { collection: 'watches', id: 11 },
      { collection: 'brands', id: 2 },
      { collection: 'users', id: 101 },
      { collection: 'users', id: 102 },
    ])
    expect(result.before).toEqual({ watches: 2, brands: 2, users: 3 })
    expect(result.after).toEqual({ watches: 1, brands: 1, users: 1 })
    expect(tables.watches.map((w) => w.id)).toEqual([10])
    expect(tables.brands.map((b) => b.id)).toEqual([1])
    expect(tables.users.map((u) => u.id)).toEqual([100])
  })

  it('prints the counts before and after', async () => {
    const { store } = fakeStore(realData())
    const { log, lines } = quiet()
    await removeRoleCheckData(store, { apply: true }, log)
    const text = lines.join('\n')
    expect(text).toMatch(/before: watches 2, brands 2, users 3/)
    expect(text).toMatch(/after: watches 1, brands 1, users 1/)
  })

  it('asks the database only about the hard-coded handle and the two hard-coded addresses', async () => {
    const { store, queries } = fakeStore(realData())
    await removeRoleCheckData(store, { apply: false }, quiet().log)
    const text = JSON.stringify(queries)
    expect(text).toContain(ROLE_CHECK_HANDLE)
    for (const email of ROLE_CHECK_EMAILS) expect(text).toContain(email)
    expect(text).not.toContain('real-watch')
    expect(text).not.toContain('owner@example.test')
  })

  it('refuses, and deletes nothing, when the database answers with any other row', async () => {
    const tables = realData()
    const { store, deleted } = fakeStore(tables, {
      async find({ collection }) {
        return { docs: tables[collection] } // a broken query that returns every row
      },
    })
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused/i)
    expect(deleted).toEqual([])
  })

  it.each(['watches', 'brands'] as const)(
    'refuses, and deletes nothing, when the %s query answers with a row of another handle',
    async (broken) => {
      const tables = realData()
      const normal = fakeStore(tables).store
      const { store, deleted } = fakeStore(tables, {
        async find(args) {
          return args.collection === broken ? { docs: tables[broken] } : normal.find(args)
        },
      })
      await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused/i)
      expect(deleted).toEqual([])
    },
  )

  it('refuses, and deletes nothing, when the users query answers with another address', async () => {
    const tables = realData()
    tables.users.push({ id: 103, email: 'someone@example.test', role: 'editor' })
    const normal = fakeStore(tables).store
    const { store, deleted } = fakeStore(tables, {
      async find(args) {
        return args.collection === 'users' ? { docs: tables.users.filter((u) => u.role !== 'owner') } : normal.find(args)
      },
    })
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused/i)
    expect(deleted).toEqual([])
  })

  it.each([
    ['the test watch', { id: 201, watch: 11, brand: 1 }],
    ['the test brand', { id: 202, watch: 10, brand: 2 }],
  ])('refuses, and deletes nothing, when a photo points at %s (removing it would leave the photo with no watch)', async (_what, photo) => {
    const tables = realData()
    tables.images.push(photo)
    const { store, deleted } = fakeStore(tables)
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused.*photo/i)
    expect(deleted).toEqual([])
  })

  it('refuses, and deletes nothing, when the test brand has any other watch', async () => {
    const tables = realData()
    tables.watches.push({ id: 12, handle: 'someone-elses-watch', brand: 2 })
    const { store, deleted } = fakeStore(tables)
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused/i)
    expect(deleted).toEqual([])
  })

  it('refuses, and deletes nothing, when a test address belongs to an owner', async () => {
    const tables = realData()
    tables.users[1].role = 'owner'
    const { store, deleted } = fakeStore(tables)
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/refused/i)
    expect(deleted).toEqual([])
  })

  it('with nothing to remove, says so and deletes nothing', async () => {
    const tables = realData()
    tables.watches = tables.watches.filter((w) => w.id !== 11)
    tables.brands = tables.brands.filter((b) => b.id !== 2)
    tables.users = tables.users.filter((u) => u.id === 100)
    const { store, deleted } = fakeStore(tables)
    const { log, lines } = quiet()
    const result = await removeRoleCheckData(store, { apply: true }, log)
    expect(deleted).toEqual([])
    expect(result.removed).toEqual({ watches: [], brands: [], users: [] })
    expect(lines.join('\n')).toMatch(/nothing to remove/i)
  })

  it('stops if the counts after do not drop by exactly the removed rows', async () => {
    const tables = realData()
    const { store } = fakeStore(tables, {
      async delete() {
        return {} // a delete that silently does nothing
      },
    })
    await expect(removeRoleCheckData(store, { apply: true }, quiet().log)).rejects.toThrow(/counts/i)
  })
})
