import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { auditAfterChange, auditAfterDelete } from '@/hooks/audit'
import type { Brand, User, Watch } from '@/payload-types'

// B-1.7 (plan v2 Task 9, slice 9.5; PRD ADM-6): the audit log. Who changed what, with the old and new value, on every
// editable table, written by a plugin and never by hand. Test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
type Name = 'owner' | 'editor' | 'sales' | 'system'
const people = {} as Record<Name, Actor>
let brandId: number
let watch: Watch

const eventsFor = async (entity: string, entityId: number | string) =>
  (
    await payload.find({
      collection: 'audit-events',
      where: { and: [{ entity: { equals: entity } }, { entityId: { equals: String(entityId) } }] },
      sort: '-createdAt',
      limit: 100,
    })
  ).docs

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales', 'system'] as const) {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-audit@example.test`, password: PASSWORD, role } })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'audit-brand', name: 'Sample Atelier' } as Brand })).id
  watch = await payload.create({
    collection: 'watches',
    data: { handle: 'audit-watch', brand: brandId, title: 'Old name' } as Watch,
  })
})

describe('what is recorded', () => {
  it('records who changed what, with the old and new value', async () => {
    await payload.update({ collection: 'watches', id: watch.id, data: { title: 'New name' }, user: people.editor, overrideAccess: false })
    const [latest] = await eventsFor('watches', watch.id)
    expect(latest).toMatchObject({ action: 'update', userEmail: people.editor.email, changes: { title: { from: 'Old name', to: 'New name' } } })
  })

  it('records only the fields that changed (a linked record is compared by its id, not by its contents)', async () => {
    await payload.update({ collection: 'watches', id: watch.id, data: { title: 'Newer name' }, user: people.editor, overrideAccess: false })
    const [latest] = await eventsFor('watches', watch.id)
    expect(Object.keys(latest.changes as object)).toEqual(['title'])
  })

  it('ADM-6: a brand edit is recorded too', async () => {
    await payload.update({ collection: 'brands', id: brandId, data: { story: 'x' }, user: people.editor, overrideAccess: false })
    const { docs } = await payload.find({
      collection: 'audit-events',
      where: { and: [{ entity: { equals: 'brands' } }, { userEmail: { equals: people.editor.email } }] },
    })
    expect(docs).toHaveLength(1)
  })

  it('records a new record, with its values, under the person who made it', async () => {
    const made = await payload.create({
      collection: 'sources',
      data: { name: 'Audit Source', url: 'https://example.com/s', dailyLimit: 10 },
      user: people.editor,
      overrideAccess: false,
    })
    const [event] = await eventsFor('sources', made.id)
    expect(event).toMatchObject({ action: 'create', userEmail: people.editor.email, changes: { name: { from: null, to: 'Audit Source' } } })
  })

  it('records a deletion, with the values that were removed', async () => {
    const made = await payload.create({ collection: 'sources', data: { name: 'Doomed Source', url: 'https://example.com/d', dailyLimit: 5 } })
    await payload.delete({ collection: 'sources', id: made.id, user: people.owner, overrideAccess: false })
    const [event] = await eventsFor('sources', made.id)
    expect(event).toMatchObject({ action: 'delete', userEmail: people.owner.email, changes: { name: { from: 'Doomed Source', to: null } } })
  })

  it('a save without a signed-in person (a script) is still recorded, with no email', async () => {
    await payload.update({ collection: 'watches', id: watch.id, data: { title: 'Script name' } })
    const [latest] = await eventsFor('watches', watch.id)
    expect(latest).toMatchObject({ action: 'update', changes: { title: { from: 'Newer name', to: 'Script name' } } })
    expect(latest.userEmail ?? null).toBeNull()
  })

  it('a save that changes nothing adds no event', async () => {
    const before = (await eventsFor('watches', watch.id)).length
    await payload.update({ collection: 'watches', id: watch.id, data: { title: 'Script name' }, user: people.editor, overrideAccess: false })
    expect(await eventsFor('watches', watch.id)).toHaveLength(before)
  })

  it('a refused save leaves no event', async () => {
    const before = (await eventsFor('watches', watch.id)).length
    await expect(
      payload.update({ collection: 'watches', id: watch.id, data: { title: 'Sales name' }, user: people.sales, overrideAccess: false }),
    ).rejects.toThrow()
    expect(await eventsFor('watches', watch.id)).toHaveLength(before)
  })
})

describe('secrets and people', () => {
  it('a password change is recorded as a password change, never with its value', async () => {
    const secret = 'another-long-password-2'
    const before = (await eventsFor('users', people.sales.id)).length
    await payload.update({ collection: 'users', id: people.sales.id, data: { password: secret }, user: people.owner, overrideAccess: false })
    const events = await eventsFor('users', people.sales.id)
    expect(events).toHaveLength(before + 1)
    expect(events[0]).toMatchObject({ action: 'update', userEmail: people.owner.email })
    expect(events[0].changes).toEqual({ password: { from: '[hidden]', to: '[hidden]' } })
    const text = JSON.stringify(events)
    expect(text).not.toContain(secret)
    expect(text).not.toContain(PASSWORD)
  })

  it('a role change records only the role (no false password change)', async () => {
    await payload.update({ collection: 'users', id: people.system.id, data: { role: 'editor' }, user: people.owner, overrideAccess: false })
    const [latest] = await eventsFor('users', people.system.id)
    expect(latest.changes).toEqual({ role: { from: 'system', to: 'editor' } })
  })

  it('a save of a person that changes nothing adds no event', async () => {
    const before = (await eventsFor('users', people.editor.id)).length
    await payload.update({ collection: 'users', id: people.editor.id, data: { role: 'editor' }, user: people.owner, overrideAccess: false })
    expect(await eventsFor('users', people.editor.id)).toHaveLength(before)
  })

  it('a new person is recorded without any secret', async () => {
    const made = await payload.create({ collection: 'users', data: { email: 'new-audit@example.test', password: PASSWORD, role: 'sales' }, user: people.owner, overrideAccess: false })
    const [event] = await eventsFor('users', made.id)
    expect(event).toMatchObject({ action: 'create', changes: { email: { from: null, to: 'new-audit@example.test' }, role: { from: null, to: 'sales' } } })
    expect(JSON.stringify(event)).not.toContain(PASSWORD)
    for (const field of ['hash', 'salt', 'apiKeyIndex', 'resetPasswordToken', 'loginAttempts', 'lockUntil']) expect(event.changes).not.toHaveProperty(field)
  })
})

describe('nobody edits the log by hand', () => {
  it('nobody can delete an audit record, not even the owner', async () => {
    const { docs } = await payload.find({ collection: 'audit-events', limit: 1 })
    await expect(payload.delete({ collection: 'audit-events', id: docs[0].id, user: people.owner, overrideAccess: false })).rejects.toThrow()
  })

  it.each(['owner', 'editor', 'system'] as const)('%s cannot change an audit record', async (name) => {
    const { docs } = await payload.find({ collection: 'audit-events', limit: 1 })
    await expect(
      payload.update({ collection: 'audit-events', id: docs[0].id, data: { userEmail: 'someone@example.test' }, user: people[name], overrideAccess: false }),
    ).rejects.toThrow()
  })

  it.each(['owner', 'editor', 'system'] as const)('%s cannot write an audit record through the API', async (name) => {
    await expect(
      payload.create({
        collection: 'audit-events',
        data: { entity: 'watches', entityId: '1', action: 'update', changes: {} },
        user: people[name],
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it('only the owner reads the log (it can hold the personal data of leads)', async () => {
    const read = (name: Name) =>
      payload.find({ collection: 'audit-events', user: people[name], overrideAccess: false }).then(
        ({ docs }) => docs.length > 0,
        () => false,
      )
    expect(await read('owner')).toBe(true)
    for (const name of ['editor', 'sales', 'system'] as const) expect(await read(name)).toBe(false)
    await expect(payload.find({ collection: 'audit-events', overrideAccess: false })).rejects.toThrow()
  })
})

describe('every table', () => {
  it('every editable table (Images and Users included) has the audit hooks; the log itself has none', () => {
    const slugs: string[] = []
    for (const collection of payload.config.collections) {
      const slug = collection.slug
      if (slug.startsWith('payload-')) continue
      const afterChange = collection.hooks?.afterChange ?? []
      const afterDelete = collection.hooks?.afterDelete ?? []
      if (slug === 'audit-events') {
        expect(afterChange).not.toContain(auditAfterChange)
        expect(afterDelete).not.toContain(auditAfterDelete)
        continue
      }
      expect(afterChange, slug).toContain(auditAfterChange)
      expect(afterDelete, slug).toContain(auditAfterDelete)
      slugs.push(slug)
    }
    expect(slugs).toEqual(expect.arrayContaining(['users', 'brands', 'watch-collections', 'watches', 'redirects', 'images', 'leads', 'market-notes']))
  })
})
