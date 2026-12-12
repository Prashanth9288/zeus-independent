import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { User } from '@/payload-types'

// Test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'

const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }

const create = (email: string, role: 'owner' | 'editor' | 'sales' | 'system') =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, role } })
const actAs = async (id: number): Promise<Actor> => ({
  ...(await payload.findByID({ collection: 'users', id, depth: 0 })),
  collection: 'users',
})
const ownersLeft = async () =>
  (await payload.count({ collection: 'users', where: { role: { equals: 'owner' } } })).totalDocs
const accountsLeft = async () => (await payload.count({ collection: 'users' })).totalDocs

// This file has a database of its own on purpose. Before people were asked to be changed one at a time,
// the requests below removed every owner, which would have broken every test that ran after them.
let owner: Actor
let secondOwner: Actor
let victim: User

beforeAll(async () => {
  owner = await actAs((await create('owner@example.test', 'owner')).id)
  secondOwner = await actAs((await create('owner-two@example.test', 'owner')).id)
  victim = await create('sales@example.test', 'sales')
})

describe('people are changed one at a time (there must always be an owner)', () => {
  it('refuses to delete every owner in one request', async () => {
    await expect(
      payload.delete({
        collection: 'users',
        where: { role: { equals: 'owner' } },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/bulk delete/i)
    expect(await ownersLeft()).toBe(2)
  })

  it('refuses to demote every owner in one request', async () => {
    await expect(
      payload.update({
        collection: 'users',
        where: { role: { equals: 'owner' } },
        data: { role: 'editor' },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/bulk edit/i)
    expect(await ownersLeft()).toBe(2)
  })

  it('refuses a bulk request even when it matches a single ordinary account', async () => {
    await expect(
      payload.delete({
        collection: 'users',
        where: { id: { equals: victim.id } },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/bulk delete/i)
    await expect(
      payload.update({
        collection: 'users',
        where: { id: { equals: victim.id } },
        data: { role: 'editor' },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/bulk edit/i)
    expect((await payload.findByID({ collection: 'users', id: victim.id, depth: 0 })).role).toBe('sales')
    expect(await accountsLeft()).toBe(3)
  })

  it('refuses a bulk request from the person who is the other owner, too', async () => {
    await expect(
      payload.delete({
        collection: 'users',
        where: { role: { equals: 'owner' } },
        user: secondOwner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/bulk delete/i)
    expect(await ownersLeft()).toBe(2)
  })

  it('still lets an owner change one account by its id', async () => {
    const changed = await payload.update({
      collection: 'users',
      id: victim.id,
      data: { role: 'editor' },
      user: owner,
      overrideAccess: false,
    })
    expect(changed.role).toBe('editor')
  })

  it('still lets an owner remove one other owner, and never the last one', async () => {
    await payload.delete({ collection: 'users', id: secondOwner.id, user: owner, overrideAccess: false })
    expect(await ownersLeft()).toBe(1)
    await expect(
      payload.delete({ collection: 'users', id: owner.id, user: owner, overrideAccess: false }),
    ).rejects.toThrow(/at least one owner/i)
    expect(await ownersLeft()).toBe(1)
  })
})
