import config from '@payload-config'
import { getPayload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { twoFactorEndpoints } from '@/auth/two-factor/endpoints'
import { confirmEnrolment, disableTwoFactor, resetTwoFactor, startEnrolment } from '@/auth/two-factor/service'
import { totpCode } from '@/auth/two-factor/totp'
import type { User } from '@/payload-types'

// B-2.5 (decision D4, PRD ADM-7): two-factor login on the test database. Test accounts and made-up passwords only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })
const previousSwitch = process.env.ZI_TWO_FACTOR

const make = async (email: string, role: User['role']) => {
  const made = await payload.create({ collection: 'users', data: { email, password: PASSWORD, role } })
  return made.id
}
const login = (email: string, extra: Record<string, string> = {}) =>
  payload.login({ collection: 'users', data: { email, password: PASSWORD }, req: { data: { email, password: PASSWORD, ...extra } } as never })
const tried = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'signed in',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
const raw = async (id: number) =>
  (await payload.db.findOne({ collection: 'users', where: { id: { equals: id } } })) as Record<string, unknown>

let ownerId: number
let editorId: number
let salesId: number
let editorSecret: string
let editorRecovery: string[]

beforeAll(async () => {
  ownerId = await make('owner-2fa@example.test', 'owner')
  editorId = await make('editor-2fa@example.test', 'editor')
  salesId = await make('sales-2fa@example.test', 'sales')
})
afterAll(() => {
  if (previousSwitch === undefined) delete process.env.ZI_TWO_FACTOR
  else process.env.ZI_TWO_FACTOR = previousSwitch
})

describe('enrolment', () => {
  it('starts with a new secret that is stored encrypted and never returned by the API', async () => {
    const { secret, uri } = await startEnrolment(payload, editorId)
    editorSecret = secret
    expect(uri).toContain(`secret=${secret}`)
    expect(JSON.stringify(await raw(editorId))).not.toContain(secret)
    const viaApi = await payload.findByID({ collection: 'users', id: editorId })
    expect(viaApi).not.toHaveProperty('twoFactorPendingSecret')
    expect(viaApi).not.toHaveProperty('twoFactorSecret')
    expect(viaApi.twoFactorEnabled).toBe(false)
  })

  it('a wrong code does not switch it on', async () => {
    expect(await confirmEnrolment(payload, editorId, '000000')).toBeNull()
    expect((await payload.findByID({ collection: 'users', id: editorId })).twoFactorEnabled).toBe(false)
  })

  it('the right code switches it on and gives ten recovery codes, stored only as hashes', async () => {
    const result = await confirmEnrolment(payload, editorId, totpCode(editorSecret, Date.now()))
    expect(result?.recoveryCodes).toHaveLength(10)
    editorRecovery = result!.recoveryCodes
    expect((await payload.findByID({ collection: 'users', id: editorId })).twoFactorEnabled).toBe(true)
    const text = JSON.stringify(await raw(editorId))
    for (const code of editorRecovery) expect(text).not.toContain(code)
    expect(text).not.toContain(editorSecret)
  })

  it('the audit log records that it was switched on, never the secret or the codes', async () => {
    const { docs } = await payload.find({
      collection: 'audit-events',
      where: { and: [{ entity: { equals: 'users' } }, { entityId: { equals: String(editorId) } }] },
      sort: '-createdAt',
      limit: 5,
    })
    expect(docs[0].changes).toEqual({ twoFactorEnabled: { from: false, to: true } })
    const text = JSON.stringify(docs)
    expect(text).not.toContain(editorSecret)
    for (const code of editorRecovery) expect(text).not.toContain(code)
  })

  it('nobody can switch it on or off, or plant a secret, through the API', async () => {
    const editor = { ...(await payload.findByID({ collection: 'users', id: editorId })), collection: 'users' as const }
    await payload.update({
      collection: 'users',
      id: salesId,
      data: { twoFactorEnabled: true, twoFactorSecret: 'AAAA' } as never,
      user: { ...(await payload.findByID({ collection: 'users', id: ownerId })), collection: 'users' },
      overrideAccess: false,
    })
    await payload.update({ collection: 'users', id: editorId, data: { twoFactorEnabled: false } as never, user: editor, overrideAccess: false })
    expect((await payload.findByID({ collection: 'users', id: salesId })).twoFactorEnabled).toBe(false)
    expect((await raw(salesId)).twoFactorSecret ?? null).toBeNull()
    expect((await payload.findByID({ collection: 'users', id: editorId })).twoFactorEnabled).toBe(true)
  })
})

describe('login with the switch off (while developing)', () => {
  beforeAll(() => {
    delete process.env.ZI_TWO_FACTOR
  })

  it('an enrolled person signs in with the password alone', async () => {
    expect(await tried(login('editor-2fa@example.test'))).toBe('signed in')
  })
})

describe('login with the switch on', () => {
  beforeAll(() => {
    process.env.ZI_TWO_FACTOR = 'on'
  })

  it('the password alone is refused', async () => {
    expect(await tried(login('editor-2fa@example.test'))).toMatch(/code/i)
  })

  it('a wrong code is refused and counts as a failed login', async () => {
    const before = Number((await raw(editorId)).loginAttempts ?? 0)
    expect(await tried(login('editor-2fa@example.test', { twoFactorCode: '000000' }))).toMatch(/code/i)
    expect(Number((await raw(editorId)).loginAttempts ?? 0)).toBe(before + 1)
  })

  it('the right code signs in; the same code cannot be used again', async () => {
    // Enrolment used up the current 30-second step, so this is the next step's code (accepted: one step of drift).
    const code = totpCode(editorSecret, Date.now() + 30_000)
    expect(await tried(login('editor-2fa@example.test', { twoFactorCode: code }))).toBe('signed in')
    expect(await tried(login('editor-2fa@example.test', { twoFactorCode: code }))).toMatch(/code/i)
  })

  it('a recovery code signs in once only', async () => {
    const recovery = editorRecovery[0]
    expect(await tried(login('editor-2fa@example.test', { recoveryCode: recovery }))).toBe('signed in')
    expect(await tried(login('editor-2fa@example.test', { recoveryCode: recovery }))).toMatch(/code/i)
    expect(await tried(login('editor-2fa@example.test', { recoveryCode: editorRecovery[1] }))).toBe('signed in')
  })

  it('a person who has not set it up cannot sign in', async () => {
    expect(await tried(login('sales-2fa@example.test'))).toMatch(/set.?up|two-factor/i)
  })

  it('the system account is unaffected: its API key still works', async () => {
    const key = 'system-api-key-made-up-for-the-test-0001'
    const systemId = await make('system-2fa@example.test', 'system')
    await payload.update({ collection: 'users', id: systemId, data: { enableAPIKey: true, apiKey: key } })
    const { user } = await payload.auth({ headers: new Headers({ Authorization: `users API-Key ${key}` }) })
    expect(user?.id).toBe(systemId)
  })
})

describe('switching it off and the owner reset', () => {
  beforeAll(() => {
    process.env.ZI_TWO_FACTOR = 'on'
  })

  it('switching it off needs a valid code', async () => {
    expect(await disableTwoFactor(payload, editorId, { code: '000000' })).toBe(false)
    expect((await payload.findByID({ collection: 'users', id: editorId })).twoFactorEnabled).toBe(true)
    expect(await disableTwoFactor(payload, editorId, { recoveryCode: editorRecovery[2] })).toBe(true)
    expect((await payload.findByID({ collection: 'users', id: editorId })).twoFactorEnabled).toBe(false)
    expect((await raw(editorId)).twoFactorSecret ?? null).toBeNull()
  })

  it('the owner can clear a person who lost their phone, who then enrols again', async () => {
    const { secret } = await startEnrolment(payload, salesId)
    await confirmEnrolment(payload, salesId, totpCode(secret, Date.now()))
    expect((await payload.findByID({ collection: 'users', id: salesId })).twoFactorEnabled).toBe(true)
    await resetTwoFactor(payload, salesId)
    expect((await payload.findByID({ collection: 'users', id: salesId })).twoFactorEnabled).toBe(false)
    expect((await raw(salesId)).twoFactorRecoveryCodes ?? null).toBeNull()
  })
})

describe('the endpoints behind the two-factor screen', () => {
  const call = async (path: string, user: unknown, data: Record<string, unknown> = {}) => {
    const endpoint = twoFactorEndpoints.find((e) => e.path === path)!
    const res = await endpoint.handler({ payload, user, data } as never)
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, cache: res.headers.get('cache-control') }
  }
  const asUser = async (id: number) => ({ ...(await payload.findByID({ collection: 'users', id })), collection: 'users' })
  let personId: number

  beforeAll(async () => {
    personId = await make('person-2fa@example.test', 'editor')
  })

  it('refuses a signed-out caller and the importer, and never lets a response be cached', async () => {
    const out = await call('/two-factor/start', null)
    expect(out).toMatchObject({ status: 401, cache: 'no-store' })
    const systemId = await make('system2-2fa@example.test', 'system')
    expect((await call('/two-factor/start', await asUser(systemId))).status).toBe(401)
  })

  it('a person sets it up for their own account: start, then confirm with a code', async () => {
    const me = await asUser(personId)
    const started = await call('/two-factor/start', me)
    expect(started.status).toBe(200)
    expect((await call('/two-factor/confirm', me, { code: '000000' })).status).toBe(400)
    const confirmed = await call('/two-factor/confirm', me, { code: totpCode(String(started.body.secret), Date.now()) })
    expect(confirmed.status).toBe(200)
    expect(confirmed.body.recoveryCodes).toHaveLength(10)
  })

  it('only the owner resets someone else, by email', async () => {
    expect((await call('/two-factor/reset', await asUser(editorId), { email: 'person-2fa@example.test' })).status).toBe(403)
    expect((await call('/two-factor/reset', await asUser(ownerId), { email: 'nobody@example.test' })).status).toBe(404)
    expect((await call('/two-factor/reset', await asUser(ownerId), { email: 'PERSON-2fa@example.test' })).status).toBe(200)
    expect((await payload.findByID({ collection: 'users', id: personId })).twoFactorEnabled).toBe(false)
  })
})

// Review findings (17 Dec 2026): Payload writes the whole account row back during login from a copy read at the
// start, so the code must be checked, and used up, before that, in one statement each.
describe('used once, even when logins arrive together', () => {
  const enrolled = async (email: string) => {
    const id = await make(email, 'editor')
    const { secret } = await startEnrolment(payload, id)
    const result = await confirmEnrolment(payload, id, totpCode(secret, Date.now()))
    return { id, secret, recovery: result!.recoveryCodes }
  }
  const signedIn = (results: string[]) => results.filter((r) => r === 'signed in').length

  beforeAll(() => {
    process.env.ZI_TWO_FACTOR = 'on'
  })

  it('the same code sent in three logins at once signs in only one of them', async () => {
    const a = await enrolled('race-code-2fa@example.test')
    const code = totpCode(a.secret, Date.now() + 30_000)
    const results = await Promise.all([1, 2, 3].map(() => tried(login('race-code-2fa@example.test', { twoFactorCode: code }))))
    expect(signedIn(results)).toBe(1)
  })

  it('the same recovery code sent in three logins at once signs in only one of them', async () => {
    const a = await enrolled('race-recovery-2fa@example.test')
    const results = await Promise.all(
      [1, 2, 3].map(() => tried(login('race-recovery-2fa@example.test', { recoveryCode: a.recovery[0] }))),
    )
    expect(signedIn(results)).toBe(1)
  })

  it('a wrong-code login at the same moment cannot bring back a used code', async () => {
    const a = await enrolled('race-undo-2fa@example.test')
    const code = totpCode(a.secret, Date.now() + 30_000)
    await Promise.all([
      tried(login('race-undo-2fa@example.test', { twoFactorCode: code })),
      tried(login('race-undo-2fa@example.test', { twoFactorCode: '000000' })),
    ])
    expect(await tried(login('race-undo-2fa@example.test', { twoFactorCode: code }))).toMatch(/code/i)
  })

  it('a password reset with a wrong code changes nothing: the old password still works', async () => {
    const a = await enrolled('reset-2fa@example.test')
    const token = await payload.forgotPassword({ collection: 'users', data: { email: 'reset-2fa@example.test' }, disableEmail: true })
    const newPassword = 'a-new-long-enough-password-2'
    const attempt = payload.resetPassword({
      collection: 'users',
      data: { token, password: newPassword },
      overrideAccess: true,
      req: { data: { token, password: newPassword, twoFactorCode: '000000' } } as never,
    })
    expect(await tried(attempt)).toMatch(/code/i)
    expect(await tried(login('reset-2fa@example.test', { twoFactorCode: totpCode(a.secret, Date.now() + 30_000) }))).toBe(
      'signed in',
    )
  })

  it('wrong codes to switch it off count as failed logins', async () => {
    const a = await enrolled('disable-count-2fa@example.test')
    const before = Number((await raw(a.id)).loginAttempts ?? 0)
    expect(await disableTwoFactor(payload, a.id, { code: '000000' })).toBe(false)
    expect(Number((await raw(a.id)).loginAttempts ?? 0)).toBe(before + 1)
  })

  it('the owner reset ends the account’s open sessions', async () => {
    const a = await enrolled('sessions-2fa@example.test')
    await login('sessions-2fa@example.test', { twoFactorCode: totpCode(a.secret, Date.now() + 30_000) })
    const sessions = async () =>
      ((await payload.findByID({ collection: 'users', id: a.id, showHiddenFields: true })) as { sessions?: unknown[] }).sessions ?? []
    expect((await sessions()).length).toBeGreaterThan(0)
    await resetTwoFactor(payload, a.id)
    expect(await sessions()).toEqual([])
  })
})

describe('the second guard at the moment of signing in', () => {
  it('with the switch on, refuses a person unless the code check passed for that account in this request', async () => {
    process.env.ZI_TWO_FACTOR = 'on'
    const { twoFactorBeforeLogin } = await import('@/auth/two-factor/service')
    const guard = (context: Record<string, unknown>, user: Record<string, unknown>) =>
      Promise.resolve().then(() => twoFactorBeforeLogin({ req: { context } as never, user, collection: {} as never, context } as never))
    await expect(guard({}, { id: 7, role: 'editor' })).rejects.toThrow(/two-factor/i)
    await expect(guard({ ziTwoFactorPassed: '8' }, { id: 7, role: 'editor' })).rejects.toThrow(/two-factor/i)
    await expect(guard({ ziTwoFactorPassed: '7' }, { id: 7, role: 'editor' })).resolves.toMatchObject({ id: 7 })
    await expect(guard({}, { id: 9, role: 'system' })).resolves.toMatchObject({ id: 9 })
  })
})

describe('using a proof up is one statement (two requests that read the account at the same time)', () => {
  it('a code checked twice from the same earlier copy of the account works only the first time', async () => {
    const { prove } = await import('@/auth/two-factor/service')
    const id = await make('stale-2fa@example.test', 'editor')
    const { secret } = await startEnrolment(payload, id)
    await confirmEnrolment(payload, id, totpCode(secret, Date.now()))
    const stale = await raw(id) // both "requests" read the account before either used the code
    const code = totpCode(secret, Date.now() + 30_000)
    expect(await prove(payload, stale as never, { code }, Date.now())).toBe(true)
    expect(await prove(payload, stale as never, { code }, Date.now())).toBe(false)
  })
})
