import config from '@payload-config'
import { randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { User } from '@/payload-types'

// Passwords and keys below are test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'

const payload = await getPayload({ config })

type Actor = User & { collection: 'users' }
type Name = 'owner' | 'editor' | 'sales' | 'system'

const create = (email: string, role: Name, password = PASSWORD) =>
  payload.create({ collection: 'users', data: { email, password, role } })
// What a signed-in request carries: the stored account plus the collection it came from.
const actAs = async (id: number): Promise<Actor> => ({
  ...(await payload.findByID({ collection: 'users', id, depth: 0 })),
  collection: 'users',
})
const roleOf = async (id: number) => (await payload.findByID({ collection: 'users', id, depth: 0 })).role
const refused = (error: unknown) => (error instanceof Error ? error.message : String(error))
// Runs an attempt that is allowed to be refused, so the test can check what was stored afterwards.
const tried = (attempt: Promise<unknown>) => attempt.then(() => 'allowed', refused)
// What Payload says when access is refused: "not allowed" when a rule says no, "not found" when the rule narrows the
// request to the person's own account and the target is someone else's. A validation error or a crash is neither.
const NOT_PERMITTED = /not allowed|not found/i
// Payload's types for unlock ask for a password it does not use, and leave out `user`, which it does honour
// like every Local API call (the owner's unlock below works and an editor's is refused, so it is read).
const unlock = (email: string, user: Actor) =>
  payload.unlock({
    collection: 'users', data: { email, password: PASSWORD }, user, overrideAccess: false,
  } as Parameters<typeof payload.unlock>[0])

const people = {} as Record<Name, Actor>
let counter = 0
const email = (label: string) => `${label}-${++counter}@example.test`

beforeAll(async () => {
  // The very first account becomes the owner, even if another role is asked for.
  const first = await create('owner@example.test', 'sales')
  people.owner = await actAs(first.id)
  people.editor = await actAs((await create('editor@example.test', 'editor')).id)
  people.sales = await actAs((await create('sales@example.test', 'sales')).id)
  people.system = await actAs((await create('system@example.test', 'system')).id)
})

describe('who the accounts are', () => {
  it('the first account becomes the owner, whatever role was asked for', () => {
    expect(people.owner.role).toBe('owner')
  })
  it('later accounts keep the role they were given', () => {
    expect([people.editor.role, people.sales.role, people.system.role]).toEqual(['editor', 'sales', 'system'])
  })
  it('refuses a role that is not one of the four', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: email('odd'), password: PASSWORD, role: 'admin' as never } }),
    ).rejects.toThrow(/role/i)
  })
  it('refuses an account with no role', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: email('none'), password: PASSWORD } as never }),
    ).rejects.toThrow(/role/i)
  })
  it('a request with nobody signed in cannot read accounts', async () => {
    await expect(payload.find({ collection: 'users', overrideAccess: false })).rejects.toThrow()
  })
  it('offers exactly the four roles in the admin', () => {
    const field = payload.collections.users.config.fields.find((f) => 'name' in f && f.name === 'role')
    expect(field && 'options' in field ? field.options.map((o) => (typeof o === 'string' ? o : o.value)) : []).toEqual([
      'owner', 'editor', 'sales', 'system',
    ])
  })
})

describe('only the owner manages people (ADM-7)', () => {
  it('an editor cannot make themselves owner', async () => {
    await tried(
      payload.update({ collection: 'users', id: people.editor.id, data: { role: 'owner' }, user: people.editor, overrideAccess: false }),
    )
    expect(await roleOf(people.editor.id)).toBe('editor')
  })
  it('an editor cannot create a user', async () => {
    await expect(
      payload.create({
        collection: 'users', user: people.editor, overrideAccess: false,
        data: { email: 'new@example.test', password: 'long-enough-password-1', role: 'editor' },
      }),
    ).rejects.toThrow(/not allowed/i)
  })
  it('an editor cannot change someone else’s password', async () => {
    await expect(
      payload.update({
        collection: 'users', id: people.owner.id, user: people.editor, overrideAccess: false,
        data: { password: 'long-enough-password-2' },
      }),
    ).rejects.toThrow(NOT_PERMITTED)
  })
  it('an editor cannot delete a user', async () => {
    await expect(
      payload.delete({ collection: 'users', id: people.owner.id, user: people.editor, overrideAccess: false }),
    ).rejects.toThrow(/not allowed/i)
  })
  it('an editor cannot delete an ordinary account either, so the refusal is not just the last-owner rule', async () => {
    const victim = await create(email('victim-delete'), 'sales')
    await expect(
      payload.delete({ collection: 'users', id: victim.id, user: people.editor, overrideAccess: false }),
    ).rejects.toThrow(/not allowed/i)
    expect(await roleOf(victim.id)).toBe('sales')
  })

  describe.each(['editor', 'sales', 'system'] as const)('the %s account', (name) => {
    it('cannot make itself owner, whether it is refused or ignored', async () => {
      await tried(
        payload.update({ collection: 'users', id: people[name].id, data: { role: 'owner' }, user: people[name], overrideAccess: false }),
      )
      expect(await roleOf(people[name].id)).toBe(name)
    })
    it('cannot create, re-password, unlock or delete anyone else', async () => {
      const as = { user: people[name], overrideAccess: false } as const
      const victim = await create(email(`victim-${name}`), 'sales')
      expect(await tried(payload.create({ collection: 'users', ...as, data: { email: email('x'), password: PASSWORD, role: name } }))).toMatch(NOT_PERMITTED)
      expect(await tried(payload.update({ collection: 'users', id: victim.id, ...as, data: { password: 'long-enough-password-2' } }))).toMatch(NOT_PERMITTED)
      expect(await tried(payload.update({ collection: 'users', id: victim.id, ...as, data: { email: email('moved') } }))).toMatch(NOT_PERMITTED)
      expect(await tried(unlock(victim.email, people[name]))).toMatch(NOT_PERMITTED)
      expect(await tried(payload.delete({ collection: 'users', id: victim.id, ...as }))).toMatch(NOT_PERMITTED)
      // Nothing happened to the account.
      expect(await payload.login({ collection: 'users', data: { email: victim.email, password: PASSWORD } })).toBeTruthy()
    })
  })

  it('an editor may change their own email and password, and signs in with the new one', async () => {
    const mine = await create(email('self'), 'editor')
    const me = await actAs(mine.id)
    const newEmail = email('self-new')
    await payload.update({
      collection: 'users', id: me.id, user: me, overrideAccess: false,
      data: { email: newEmail, password: 'another-long-password-3' },
    })
    expect(await payload.login({ collection: 'users', data: { email: newEmail, password: 'another-long-password-3' } })).toBeTruthy()
    expect(await roleOf(me.id)).toBe('editor')
  })

  it('the owner can create, re-role, re-password and delete accounts', async () => {
    const as = { user: people.owner, overrideAccess: false } as const
    const made = await payload.create({ collection: 'users', ...as, data: { email: email('made'), password: PASSWORD, role: 'sales' } })
    expect(made.role).toBe('sales')
    await payload.update({ collection: 'users', id: made.id, ...as, data: { role: 'editor', password: 'another-long-password-3' } })
    expect(await roleOf(made.id)).toBe('editor')
    expect(await payload.login({ collection: 'users', data: { email: made.email, password: 'another-long-password-3' } })).toBeTruthy()
    await payload.delete({ collection: 'users', id: made.id, ...as })
    await expect(payload.findByID({ collection: 'users', id: made.id })).rejects.toThrow()
  })
})

describe('the admin door (access.admin)', () => {
  const mayOpen = () => payload.collections.users.config.access.admin!
  it('the system account cannot open the admin', async () => {
    expect(await mayOpen()({ req: { user: people.system } } as never)).toBe(false)
  })
  it.each(['owner', 'editor', 'sales'] as const)('the %s account can', async (name) => {
    expect(await mayOpen()({ req: { user: people[name] } } as never)).toBe(true)
  })
  it('an account whose role is missing cannot', async () => {
    expect(await mayOpen()({ req: { user: { ...people.editor, role: undefined } } } as never)).toBe(false)
  })
})

describe('passwords (PRD security)', () => {
  it('PRD security: a password shorter than 12 characters is refused', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: 'short@example.test', password: 'abc12345', role: 'editor' } }),
    ).rejects.toThrow(/12/)
  })
  it('a password of exactly 12 characters is accepted', async () => {
    const made = await create(email('twelve'), 'sales', 'a'.repeat(12))
    expect(made.id).toBeTruthy()
  })
  it('refuses a short new password when changing an existing one', async () => {
    const mine = await actAs((await create(email('change'), 'editor')).id)
    await expect(
      payload.update({ collection: 'users', id: mine.id, user: mine, overrideAccess: false, data: { password: 'short' } }),
    ).rejects.toThrow(/at least 12 characters/)
    // The old password still works.
    expect(await payload.login({ collection: 'users', data: { email: mine.email, password: PASSWORD } })).toBeTruthy()
  })
  it('refuses a password of only spaces, which would pass the length rule but could never sign in', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: email('blank'), password: ' '.repeat(14), role: 'editor' } }),
    ).rejects.toThrow(/blank/i)
  })
  it('every refusal is a 400 with its message, so the admin shows it instead of "Something went wrong."', async () => {
    const mine = await actAs((await create(email('status'), 'editor')).id)
    const target = await create(email('status-reset'), 'editor')
    const token = await payload.forgotPassword({ collection: 'users', data: { email: target.email }, disableEmail: true })
    const refusals = [
      () => payload.create({ collection: 'users', data: { email: email('status-new'), password: 'short', role: 'editor' } }),
      () => payload.create({ collection: 'users', data: { email: email('status-blank'), password: ' '.repeat(14), role: 'editor' } }),
      () => payload.update({ collection: 'users', id: mine.id, user: mine, overrideAccess: false, data: { password: 'short' } }),
      () => payload.resetPassword({ collection: 'users', data: { token, password: 'short' }, overrideAccess: true }),
    ]
    for (const attempt of refusals) {
      await expect(attempt()).rejects.toMatchObject({
        isPublic: true,
        message: expect.stringMatching(/at least 12 characters|blank/),
        status: 400,
      })
    }
  })
  it('refuses a short password on a reset too (a reset never hands the new password to the save hook)', async () => {
    const target = await create(email('reset'), 'editor')
    const token = await payload.forgotPassword({ collection: 'users', data: { email: target.email }, disableEmail: true })
    await expect(
      payload.resetPassword({ collection: 'users', data: { token, password: 'short' }, overrideAccess: true }),
    ).rejects.toThrow(/at least 12 characters/)
    // The refused reset did not use up the token or change the password.
    expect(await payload.login({ collection: 'users', data: { email: target.email, password: PASSWORD } })).toBeTruthy()
    await payload.resetPassword({ collection: 'users', data: { token, password: 'a-brand-new-password-4' }, overrideAccess: true })
    expect(await payload.login({ collection: 'users', data: { email: target.email, password: 'a-brand-new-password-4' } })).toBeTruthy()
  })
})

describe('login protection', () => {
  it('locks an account after five wrong passwords, even for the right one, until it is unlocked by the owner', async () => {
    const target = await create(email('lock'), 'editor')
    const wrong = { collection: 'users', data: { email: target.email, password: 'not-the-password-0' } } as const
    for (let i = 0; i < 5; i++) await tried(payload.login(wrong))
    await expect(
      payload.login({ collection: 'users', data: { email: target.email, password: PASSWORD } }),
    ).rejects.toThrow(/locked/i)

    // An editor cannot unlock it.
    expect(await tried(unlock(target.email, people.editor))).toMatch(NOT_PERMITTED)
    await expect(
      payload.login({ collection: 'users', data: { email: target.email, password: PASSWORD } }),
    ).rejects.toThrow(/locked/i)

    // The owner can.
    await unlock(target.email, people.owner)
    expect(await payload.login({ collection: 'users', data: { email: target.email, password: PASSWORD } })).toBeTruthy()
  })
  it('four wrong passwords do not lock it and a right one starts the count again; the fifth locks it for ten minutes', async () => {
    const target = await create(email('boundary'), 'editor')
    const wrong = { collection: 'users', data: { email: target.email, password: 'not-the-password-0' } } as const
    const right = { collection: 'users', data: { email: target.email, password: PASSWORD } } as const
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) await expect(payload.login(wrong)).rejects.toThrow(/incorrect/i)
      expect(await payload.login(right)).toBeTruthy()
    }
    for (let i = 0; i < 5; i++) await tried(payload.login(wrong))
    const stored = await payload.findByID({ collection: 'users', id: target.id, depth: 0, showHiddenFields: true })
    const minutes = (new Date(stored.lockUntil as string).getTime() - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(9.5)
    expect(minutes).toBeLessThanOrEqual(10)
  })
  it('is set to five tries and a ten minute lock', () => {
    const { auth } = payload.collections.users.config
    expect(auth.maxLoginAttempts).toBe(5)
    expect(auth.lockTime).toBe(600_000)
    expect(auth.useAPIKey).toBe(true)
  })
  it('trusts login cookies only from the two local addresses, and leaves the server address unset on this computer', () => {
    expect(payload.config.csrf).toEqual(['http://127.0.0.1:3000', 'http://localhost:3000'])
    expect(payload.config.serverURL).toBe('')
  })
  it('ignores a login cookie sent from another site or another port, and accepts it from the local addresses', async () => {
    const mine = await create(email('cookie'), 'editor')
    const { token } = await payload.login({ collection: 'users', data: { email: mine.email, password: PASSWORD } })
    const cookie = `${payload.config.cookiePrefix}-token=${token}`
    const sentWith = async (extra: Record<string, string>) =>
      (await payload.auth({ headers: new Headers({ cookie, ...extra }) })).user?.email ?? null

    expect(await sentWith({ origin: 'https://evil.example' })).toBeNull()
    expect(await sentWith({ origin: 'http://127.0.0.1:3001' })).toBeNull()
    expect(await sentWith({ 'sec-fetch-site': 'cross-site' })).toBeNull()
    expect(await sentWith({ origin: 'http://127.0.0.1:3000' })).toBe(mine.email)
    expect(await sentWith({ origin: 'http://localhost:3000' })).toBe(mine.email)
    expect(await sentWith({ 'sec-fetch-site': 'same-origin' })).toBe(mine.email)
  })
})

describe('the system (importer) account', () => {
  const asApiKey = (key: string) => new Headers({ Authorization: `users API-Key ${key}` })

  it('cannot sign in with a password, as the roles table says, and the refusal looks like a wrong password', async () => {
    const wrong = await tried(payload.login({ collection: 'users', data: { email: people.system.email, password: 'not-the-password-0' } }))
    const right = await tried(payload.login({ collection: 'users', data: { email: people.system.email, password: PASSWORD } }))
    expect(right).not.toBe('allowed')
    expect(right).toBe(wrong)
  })
  it('cannot get a session from a password reset either, and the refused reset leaves the account as it was', async () => {
    const stored = () => payload.findByID({ collection: 'users', id: people.system.id, depth: 0, showHiddenFields: true })
    const before = await stored()
    const token = await payload.forgotPassword({ collection: 'users', data: { email: people.system.email }, disableEmail: true })
    await expect(
      payload.resetPassword({ collection: 'users', data: { token, password: 'a-brand-new-password-5' }, overrideAccess: true }),
    ).rejects.toThrow(/incorrect/i)
    const after = await stored()
    expect(after.hash).toBe(before.hash)
    expect(after.sessions ?? []).toEqual(before.sessions ?? [])
  })
  it('works with the API key the owner gives it', async () => {
    const key = randomUUID()
    await payload.update({
      collection: 'users', id: people.system.id, user: people.owner, overrideAccess: false,
      data: { enableAPIKey: true, apiKey: key },
    })
    const { user } = await payload.auth({ headers: asApiKey(key) })
    expect(user?.role).toBe('system')
    expect(user?.id).toBe(people.system.id)
    // A different key is nobody.
    expect((await payload.auth({ headers: asApiKey(randomUUID()) })).user).toBeNull()
  })
  it('keeps the key out of what other accounts can read', async () => {
    const key = randomUUID()
    await payload.update({
      collection: 'users', id: people.system.id, user: people.owner, overrideAccess: false,
      data: { enableAPIKey: true, apiKey: key },
    })
    const secret = ['apiKey', 'apiKeyIndex', 'hasAPIKey', 'hash', 'salt', 'resetPasswordToken', 'resetPasswordExpiration', 'lockUntil', 'loginAttempts']
    for (const name of ['editor', 'sales'] as const) {
      const seen = await payload.find({ collection: 'users', user: people[name], overrideAccess: false, depth: 0, limit: 100 })
      // B8: an editor or sales account sees only its own account, so never the keyed one.
      expect(seen.docs.map((doc) => doc.id)).toEqual([people[name].id])
      expect(JSON.stringify(seen.docs)).not.toContain(key)
      for (const doc of seen.docs) for (const field of secret) expect(doc).not.toHaveProperty(field)
      // Asking for the keyed account directly is refused too.
      await expect(
        payload.findByID({ collection: 'users', id: people.system.id, user: people[name], overrideAccess: false, depth: 0 }),
      ).rejects.toThrow(NOT_PERMITTED)
    }
    // The owner may see that a key exists, and still never the key.
    const asOwner = await payload.find({ collection: 'users', user: people.owner, overrideAccess: false, depth: 0, limit: 100 })
    // The owner's list must really contain the keyed account, or "the key never shows" would prove nothing.
    expect(asOwner.docs.some((doc) => doc.id === people.system.id)).toBe(true)
    expect(asOwner.docs.find((doc) => doc.id === people.system.id)?.hasAPIKey).toBe(true)
    expect(JSON.stringify(asOwner.docs)).not.toContain(key)
    for (const field of secret.filter((f) => f !== 'hasAPIKey')) {
      for (const doc of asOwner.docs) expect(doc).not.toHaveProperty(field)
    }
  })
  it('cannot be given a key by an editor or sales, for themselves or for it', async () => {
    for (const name of ['editor', 'sales'] as const) {
      const key = randomUUID()
      await tried(payload.update({ collection: 'users', id: people[name].id, user: people[name], overrideAccess: false, data: { enableAPIKey: true, apiKey: key } }))
      await tried(payload.update({ collection: 'users', id: people.system.id, user: people[name], overrideAccess: false, data: { enableAPIKey: true, apiKey: key } }))
      expect((await payload.auth({ headers: asApiKey(key) })).user).toBeNull()
    }
  })
})

describe('the last owner', () => {
  it('cannot be deleted', async () => {
    await expect(
      payload.delete({ collection: 'users', id: people.owner.id, user: people.owner, overrideAccess: false }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/at least one owner/i), status: 400 })
    expect(await roleOf(people.owner.id)).toBe('owner')
  })
  it('cannot be turned into something else', async () => {
    await expect(
      payload.update({ collection: 'users', id: people.owner.id, user: people.owner, overrideAccess: false, data: { role: 'editor' } }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/at least one owner/i), status: 400 })
    expect(await roleOf(people.owner.id)).toBe('owner')
  })
  it('can be, once there is another owner', async () => {
    const second = await payload.create({ collection: 'users', data: { email: email('second'), password: PASSWORD, role: 'owner' } })
    expect(second.role).toBe('owner')
    await payload.update({ collection: 'users', id: second.id, user: people.owner, overrideAccess: false, data: { role: 'editor' } })
    expect(await roleOf(second.id)).toBe('editor')
    await payload.update({ collection: 'users', id: second.id, user: people.owner, overrideAccess: false, data: { role: 'owner' } })
    await payload.delete({ collection: 'users', id: second.id, user: people.owner, overrideAccess: false })
    // The original owner is still the only one.
    expect(await roleOf(people.owner.id)).toBe('owner')
  })
})

// The rules above are exercised through whole requests, where two layers can hide each other (for
// example a refused role also makes "create" fail). These ask each rule directly, for every role.
describe('the access rules, asked directly', () => {
  const fieldsOf = () => payload.collections.users.config.fields as unknown as Array<{ access?: Record<string, unknown>; name?: string }>
  const fieldNamed = (name: string) => fieldsOf().find((f) => f.name === name)
  const ask = async (rule: unknown, who: Name | null) =>
    (rule as (args: unknown) => unknown)({ req: { user: who ? people[who] : null } })
  const everyone = ['owner', 'editor', 'sales', 'system'] as const
  const ownerOnly = { owner: true, editor: false, sales: false, system: false }

  it.each(['create', 'delete', 'unlock'] as const)('%s is for the owner only', async (rule) => {
    const access = payload.collections.users.config.access as Record<string, unknown>
    for (const who of everyone) expect(await ask(access[rule], who)).toBe(ownerOnly[who])
    expect(await ask(access[rule], null)).toBe(false)
  })
  it('update: the owner may change anyone, everyone else only their own account, nobody signed in no one', async () => {
    const { update } = payload.collections.users.config.access as Record<string, unknown>
    expect(await ask(update, 'owner')).toBe(true)
    for (const who of ['editor', 'sales', 'system'] as const) {
      expect(await ask(update, who)).toEqual({ id: { equals: people[who].id } })
    }
    expect(await ask(update, null)).toBe(false)
  })
  // B8 (owner's decision, 12 December 2026): the owner sees every account, everyone else sees only their own.
  it('read: the owner sees every account, everyone else only their own, nobody signed in none', async () => {
    const { read } = payload.collections.users.config.access as Record<string, unknown>
    expect(await ask(read, 'owner')).toBe(true)
    for (const who of ['editor', 'sales', 'system'] as const) {
      expect(await ask(read, who)).toEqual({ id: { equals: people[who].id } })
    }
    expect(await ask(read, null)).toBe(false)
  })
  it('the admin door: owner, editor and sales only, and nobody who is not signed in', async () => {
    const { admin } = payload.collections.users.config.access as Record<string, unknown>
    for (const who of everyone) expect(await ask(admin, who)).toBe(who !== 'system')
    expect(await ask(admin, null)).toBe(false)
  })
  it.each(['role', 'apiKey', 'enableAPIKey', 'apiKeyIndex'])('the %s field can be written by the owner only', async (name) => {
    const field = fieldNamed(name)
    expect(field, `no field named ${name}`).toBeTruthy()
    for (const operation of ['create', 'update'] as const) {
      const rule = field?.access?.[operation]
      expect(typeof rule, `${name}.${operation} has no rule of its own`).toBe('function')
      for (const who of everyone) expect(await ask(rule, who)).toBe(ownerOnly[who])
    }
  })
})
