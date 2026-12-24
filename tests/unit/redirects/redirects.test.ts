import { describe, expect, it } from 'vitest'

import { findRedirect, type RedirectStore } from '@/server/redirects'

// B-2.3 (contract C11): the not-found page asks redirectFor(kind, from) whether an old handle moved. This is the
// lookup behind it, with a stand-in store. Made-up rows only.
type Row = { kind: 'brand' | 'watch'; from: string; to: string; id: number }
const rows: Row[] = [
  { id: 1, kind: 'brand', from: 'old-atelier', to: 'new-atelier' },
  { id: 2, kind: 'watch', from: 'old-piece', to: 'new-piece' },
]

function store() {
  const asked: unknown[] = []
  const s: RedirectStore = {
    async find({ where }) {
      asked.push(where)
      const w = where as { and: [{ kind: { equals: string } }, { from: { equals: string } }] }
      const kind = w.and[0].kind.equals
      const from = w.and[1].from.equals
      return { docs: rows.filter((r) => r.kind === kind && r.from === from) }
    },
  }
  return { s, asked }
}

describe('findRedirect', () => {
  it('finds an old brand handle and returns where it moved', async () => {
    expect(await findRedirect(store().s, 'brand', 'old-atelier')).toEqual({ kind: 'brand', from: 'old-atelier', to: 'new-atelier' })
  })

  it('keeps brand and watch handles apart', async () => {
    expect(await findRedirect(store().s, 'watch', 'old-atelier')).toBeNull()
    expect(await findRedirect(store().s, 'watch', 'old-piece')).toEqual({ kind: 'watch', from: 'old-piece', to: 'new-piece' })
  })

  it('returns null for a handle that never moved', async () => {
    expect(await findRedirect(store().s, 'brand', 'never-moved')).toBeNull()
  })

  it('reads an address the way handles are stored: trimmed and lower case', async () => {
    expect(await findRedirect(store().s, 'brand', '  Old-Atelier ')).toEqual({ kind: 'brand', from: 'old-atelier', to: 'new-atelier' })
  })

  it.each(['', '   ', 'a/b', 'a b', '../x', 'x'.repeat(300)])('does not ask the database about a value that is not a handle (%j)', async (from) => {
    const { s, asked } = store()
    expect(await findRedirect(s, 'brand', from)).toBeNull()
    expect(asked).toEqual([])
  })

  it('never answers with a redirect to the same handle (no loop)', async () => {
    const s: RedirectStore = { find: async () => ({ docs: [{ kind: 'brand', from: 'same', to: 'same' }] }) }
    expect(await findRedirect(s, 'brand', 'same')).toBeNull()
  })
})
