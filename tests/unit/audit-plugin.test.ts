import type { CollectionConfig, Config, Field } from 'payload'
import { describe, expect, it } from 'vitest'

import { auditAfterChange, auditAfterDelete, auditPlugin, linksAsIds } from '@/hooks/audit'

// B-1.7: the audit plugin adds its hooks to every editable table without editing any collection file, and compares
// linked records by id so a save is not reported as changing a link it did not touch.
const own = () => undefined
const table = (slug: string, hooks?: CollectionConfig['hooks']): CollectionConfig => ({ slug, fields: [], ...(hooks ? { hooks } : {}) })

describe('auditPlugin', () => {
  const base: Config = {
    collections: [table('watches', { afterChange: [own] }), table('users'), table('audit-events'), table('payload-preferences')],
  } as unknown as Config

  it('adds afterChange and afterDelete to every editable table, after its own hooks', async () => {
    const out = await auditPlugin(base)
    const watches = out.collections!.find((c) => c.slug === 'watches')!
    expect(watches.hooks?.afterChange).toEqual([own, auditAfterChange])
    expect(watches.hooks?.afterDelete).toEqual([auditAfterDelete])
    const users = out.collections!.find((c) => c.slug === 'users')!
    expect(users.hooks?.afterChange).toEqual([auditAfterChange])
  })

  it("never hooks the log itself or Payload's own tables", async () => {
    const out = await auditPlugin(base)
    for (const slug of ['audit-events', 'payload-preferences']) {
      const hooks = out.collections!.find((c) => c.slug === slug)!.hooks
      expect(hooks?.afterChange ?? []).not.toContain(auditAfterChange)
      expect(hooks?.afterDelete ?? []).not.toContain(auditAfterDelete)
    }
  })

  it('leaves every collection definition it was given unchanged (no collection file is edited)', async () => {
    const watches = table('watches', { afterChange: [own] })
    const before = JSON.stringify(watches.hooks)
    await auditPlugin({ collections: [watches] } as unknown as Config)
    expect(JSON.stringify(watches.hooks)).toBe(before)
    expect(watches.hooks?.afterChange).toEqual([own])
  })

  it('works when there are no collections', async () => {
    expect((await auditPlugin({} as Config)).collections ?? []).toEqual([])
  })
})

describe('linksAsIds', () => {
  const fields: Field[] = [
    { name: 'title', type: 'text' },
    { name: 'brand', type: 'relationship', relationTo: 'brands' },
    { name: 'tags', type: 'relationship', relationTo: 'brands', hasMany: true },
    { name: 'either', type: 'relationship', relationTo: ['brands', 'watches'] },
    { name: 'photo', type: 'upload', relationTo: 'images' },
    { name: 'box', type: 'group', fields: [{ name: 'owner', type: 'relationship', relationTo: 'users' }, { name: 'note', type: 'text' }] },
    { name: 'rows', type: 'array', fields: [{ name: 'item', type: 'relationship', relationTo: 'watches' }] },
    { type: 'row', fields: [{ name: 'inRow', type: 'relationship', relationTo: 'brands' }] },
    { type: 'tabs', tabs: [{ label: 'A', fields: [{ name: 'inTab', type: 'relationship', relationTo: 'brands' }] }, { name: 'named', fields: [{ name: 'deep', type: 'relationship', relationTo: 'brands' }] }] },
  ] as Field[]

  it('replaces a linked record by its id, wherever it sits, and keeps every other value', () => {
    const doc = {
      title: 'T',
      brand: { id: 1, name: 'B' },
      tags: [{ id: 2 }, 3],
      either: { relationTo: 'watches', value: { id: 4, title: 'W' } },
      photo: { id: 5, url: 'https://x' },
      box: { owner: { id: 6, email: 'a@example.test' }, note: 'n' },
      rows: [{ id: 'r1', item: { id: 7 } }],
      inRow: { id: 8 },
      inTab: { id: 9 },
      named: { deep: { id: 10 } },
    }
    expect(linksAsIds(fields, doc)).toEqual({
      title: 'T',
      brand: 1,
      tags: [2, 3],
      either: { relationTo: 'watches', value: 4 },
      photo: 5,
      box: { owner: 6, note: 'n' },
      rows: [{ id: 'r1', item: 7 }],
      inRow: 8,
      inTab: 9,
      named: { deep: 10 },
    })
  })

  it('leaves ids, nulls and missing links as they are', () => {
    expect(linksAsIds(fields, { brand: 1, tags: null, either: { relationTo: 'brands', value: 2 } })).toEqual({
      brand: 1,
      tags: null,
      either: { relationTo: 'brands', value: 2 },
    })
  })

  it('drops hidden fields, at the top and inside a group (sign-in fields are read before a save but not after it)', () => {
    const withHidden = [
      ...fields,
      { name: 'hash', type: 'text', hidden: true },
      { name: 'inner', type: 'group', fields: [{ name: 'secret', type: 'text', hidden: true }, { name: 'shown', type: 'text' }] },
    ] as Field[]
    expect(linksAsIds(withHidden, { title: 'T', hash: 'x', inner: { secret: 'y', shown: 'z' } })).toEqual({ title: 'T', inner: { shown: 'z' } })
  })

  it('drops join fields (they are read from other tables, not stored on this record)', () => {
    const withJoin = [...fields, { name: 'watches', type: 'join', collection: 'watches', on: 'brand' }] as Field[]
    expect(linksAsIds(withJoin, { title: 'T', watches: { docs: [{ id: 1 }] } })).toEqual({ title: 'T' })
  })
})
