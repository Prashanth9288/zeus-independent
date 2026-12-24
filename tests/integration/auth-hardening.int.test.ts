import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { signInResponse } from './sign-in'

// B-2.4 part 3a, go-live item 1 (Task 7 evidence, list B): the sign-in cookie. Payload's own REST sign-in route is
// called as the admin calls it. Passwords are test values for the disposable test database only.
const PASSWORD = 'long-enough-password-1'
const EMAIL = 'cookie-owner@example.test'
const payload = await getPayload({ config })
// The browser's fetch from the admin sends Sec-Fetch-Site; Payload's CSRF check accepts a cookie only then.
const sameSite = { 'sec-fetch-site': 'same-origin' }
const whoIs = async (headers: Record<string, string>) => (await payload.auth({ headers: new Headers(headers) })).user?.email

let setCookie = ''
let token = ''
let body: Record<string, unknown> = {}

beforeAll(async () => {
  await payload.create({ collection: 'users', data: { email: EMAIL, password: PASSWORD, role: 'owner' } })
  const response = await signInResponse(EMAIL, PASSWORD)
  expect(response.status).toBe(200)
  body = (await response.json()) as Record<string, unknown>
  setCookie = response.headers.get('set-cookie') ?? ''
  token = /zi-token=([^;]+)/.exec(setCookie)?.[1] ?? ''
})

describe('the sign-in cookie (go-live item 1)', () => {
  it('is our own cookie, zi-token, not the name every Payload app on the host shares', () => {
    expect(setCookie).toMatch(/^zi-token=/)
    expect(setCookie).not.toMatch(/payload-token/)
    expect(token).not.toBe('')
  })

  it('cannot be read by page scripts and is not sent with cross-site requests', () => {
    expect(setCookie).toMatch(/;\s*HttpOnly/i)
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i)
    expect(setCookie).toMatch(/;\s*Path=\//i)
  })

  it('is not marked Secure on this computer (plain http), and is once the admin has an https address (unit test)', () => {
    expect(setCookie).not.toMatch(/;\s*Secure/i)
  })

  it('is never handed to page scripts in the sign-in answer', () => {
    expect(body.token).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain(token)
    expect((body.user as { email?: string } | undefined)?.email).toBe(EMAIL)
  })

  it('is set on the accounts table itself (Users.ts), with the cookie prefix and token order set by the plugin', () => {
    const { auth } = payload.collections.users.config
    expect(auth.removeTokenFromResponses).toBe(true)
    expect(auth.cookies).toMatchObject({ sameSite: 'Lax', secure: false })
    expect(payload.config.cookiePrefix).toBe('zi')
    expect(payload.config.auth.jwtOrder).toEqual(['cookie'])
  })

  it('a Local API sign-in returns no token either', async () => {
    const result = await payload.login({ collection: 'users', data: { email: EMAIL, password: PASSWORD } })
    expect(result.user?.email).toBe(EMAIL)
    expect(result.token).toBeUndefined()
  })
})

describe('only the cookie signs a request in (go-live item 1: cookie-only token order)', () => {
  it('the cookie works', async () => {
    expect(await whoIs({ cookie: `zi-token=${token}`, ...sameSite })).toBe(EMAIL)
  })

  it('the same token in an Authorization header does not, whatever its scheme', async () => {
    expect(await whoIs({ authorization: `JWT ${token}` })).toBeUndefined()
    expect(await whoIs({ authorization: `Bearer ${token}` })).toBeUndefined()
  })

  it("Payload's default cookie name does not", async () => {
    expect(await whoIs({ cookie: `payload-token=${token}`, ...sameSite })).toBeUndefined()
  })
})

// Go-live item 2, against the real sign-in route. Each test uses its own made-up address (x-real-ip, as the host sets it).
const restCall = async (path: string, body: Record<string, unknown>, address: string) => {
  const { REST_POST } = await import('@payloadcms/next/routes')
  return REST_POST(config)(
    new Request(`http://localhost:3000/api/users/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': address },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ slug: ['users', path] }) },
  )
}

describe('sign-in attempts are limited per address (go-live item 2)', () => {
  it('the eleventh attempt within a minute from one address gets 429, even with the right password', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await restCall('login', { email: `nobody-${i}@example.test`, password: PASSWORD }, '198.51.100.20')).status).toBe(401)
    }
    const refused = await restCall('login', { email: EMAIL, password: PASSWORD }, '198.51.100.20')
    expect(refused.status).toBe(429)
    expect(JSON.stringify(await refused.json())).toMatch(/too many sign-in attempts/i)
  })

  it('counts IPv6 per /64: ten tries from ten addresses of one /64 use up its minute', async () => {
    for (let i = 1; i <= 10; i++) {
      expect((await restCall('login', { email: `nobody-v6-${i}@example.test`, password: PASSWORD }, `2001:db8:5:6::${i}`)).status).toBe(401)
    }
    expect((await restCall('login', { email: EMAIL, password: PASSWORD }, '2001:db8:5:6::ab')).status).toBe(429)
  })

  it('another address is not slowed', async () => {
    expect((await restCall('login', { email: EMAIL, password: PASSWORD }, '198.51.100.21')).status).toBe(200)
  })

  it('server code signing in (the Local API) is not limited', async () => {
    for (let i = 0; i < 12; i++) {
      expect((await payload.login({ collection: 'users', data: { email: EMAIL, password: PASSWORD } })).user?.email).toBe(EMAIL)
    }
  })
})

describe('forgot-password requests have a minimum interval (go-live item 2)', () => {
  it('a second request for the same email within a minute gets 429, from any address', async () => {
    expect((await restCall('forgot-password', { email: EMAIL }, '198.51.100.30')).status).toBe(200)
    const again = await restCall('forgot-password', { email: EMAIL }, '198.51.100.31')
    expect(again.status).toBe(429)
  })

  it('answers the same for an email that has no account, so the limit tells nobody which accounts exist', async () => {
    expect((await restCall('forgot-password', { email: 'no-such-person@example.test' }, '198.51.100.32')).status).toBe(200)
    expect((await restCall('forgot-password', { email: 'no-such-person@example.test' }, '198.51.100.33')).status).toBe(429)
  })

  // Review fix: the in-memory limit lives in one server instance. Payload's own interval is kept in the database
  // (reset_password_requested_at, reserved atomically), so it holds across instances; it is set to one minute.
  it("Payload's own reset interval, kept in the database, is one minute: a request 30 seconds after the last sends no new link", async () => {
    const stored = async () =>
      (await payload.find({ collection: 'users', where: { email: { equals: EMAIL } }, overrideAccess: true, showHiddenFields: true })).docs[0] as unknown as {
        id: number
        resetPasswordToken?: string
      }
    await payload.forgotPassword({ collection: 'users', data: { email: EMAIL }, disableEmail: false })
    const first = await stored()
    expect(first.resetPasswordToken).toBeTruthy()
    // Pretend that request was 30 seconds ago (Payload's default interval is 15 seconds).
    await payload.db.updateOne({
      collection: 'users',
      id: first.id,
      data: { resetPasswordRequestedAt: new Date(Date.now() - 30_000).toISOString() },
    })
    await payload.forgotPassword({ collection: 'users', data: { email: EMAIL }, disableEmail: false })
    expect((await stored()).resetPasswordToken).toBe(first.resetPasswordToken)
    expect(payload.collections.users.config.auth.forgotPassword).toMatchObject({ minRequestInterval: 60_000 })
  })

  it('server code (the Local API) is not limited', async () => {
    for (let i = 0; i < 3; i++) {
      await payload.forgotPassword({ collection: 'users', data: { email: EMAIL }, disableEmail: true })
    }
  })
})

// Go-live item 5: API keys only on the system account, and never a short one.
describe('API keys (go-live item 5)', () => {
  const owner = () => payload.find({ collection: 'users', where: { email: { equals: EMAIL } }, overrideAccess: true }).then((r) => r.docs[0])
  const KEY = 'a-made-up-test-key-that-is-long-enough-01'

  it('the owner cannot give an editor an API key', async () => {
    const editor = await payload.create({ collection: 'users', data: { email: 'keyed-editor@example.test', password: PASSWORD, role: 'editor' } })
    await expect(
      payload.update({ collection: 'users', id: editor.id, user: await owner(), overrideAccess: false, data: { enableAPIKey: true, apiKey: KEY } }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only the system account/i) })
  })

  it('nor create a non-system account with one', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: 'keyed-sales@example.test', password: PASSWORD, role: 'sales', enableAPIKey: true, apiKey: KEY } }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only the system account/i) })
  })

  it('the system account cannot have a key shorter than 32 characters', async () => {
    const system = await payload.create({ collection: 'users', data: { email: 'keyed-system@example.test', password: PASSWORD, role: 'system' } })
    await expect(
      payload.update({ collection: 'users', id: system.id, data: { enableAPIKey: true, apiKey: 'x'.repeat(31) } }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/at least 32 characters/i) })
    await payload.update({ collection: 'users', id: system.id, data: { enableAPIKey: true, apiKey: 'x'.repeat(32) } })
    const { user } = await payload.auth({ headers: new Headers({ Authorization: `users API-Key ${'x'.repeat(32)}` }) })
    expect(user?.id).toBe(system.id)
  })

  // Review fix: Payload signs a request in from the stored key alone (apiKeyIndex); enableAPIKey is not checked. The
  // admin's own "Generate" button on a new account sends only apiKey, so the rule must look at the key itself.
  it('the owner cannot give an editor a key without the switch either (as the admin Generate button sends it)', async () => {
    const editor = await payload.create({ collection: 'users', data: { email: 'keyed-editor-2@example.test', password: PASSWORD, role: 'editor' } })
    await expect(
      payload.update({ collection: 'users', id: editor.id, user: await owner(), overrideAccess: false, data: { apiKey: KEY } }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only the system account/i) })
    expect((await payload.auth({ headers: new Headers({ Authorization: `users API-Key ${KEY}` }) })).user).toBeNull()
  })

  it('nor create an owner with a key and the switch off', async () => {
    await expect(
      payload.create({ collection: 'users', data: { email: 'keyed-owner@example.test', password: PASSWORD, role: 'owner', enableAPIKey: false, apiKey: KEY } }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only the system account/i) })
  })

  it('a short key is refused even with the switch off', async () => {
    const system = await payload.create({ collection: 'users', data: { email: 'keyed-system-3@example.test', password: PASSWORD, role: 'system' } })
    await expect(payload.update({ collection: 'users', id: system.id, data: { apiKey: 'a' } })).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/at least 32 characters/i),
    })
  })

  it('a system account whose key was set without the switch cannot be moved off the system role; once the key is removed it can', async () => {
    const system = await payload.create({
      collection: 'users',
      data: { email: 'keyed-system-4@example.test', password: PASSWORD, role: 'system', apiKey: `${KEY}-4` },
    })
    expect((await payload.auth({ headers: new Headers({ Authorization: `users API-Key ${KEY}-4` }) })).user?.id).toBe(system.id)
    await expect(payload.update({ collection: 'users', id: system.id, data: { role: 'owner' } })).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/only the system account/i),
    })
    await payload.update({ collection: 'users', id: system.id, data: { enableAPIKey: false, apiKey: null } })
    expect((await payload.auth({ headers: new Headers({ Authorization: `users API-Key ${KEY}-4` }) })).user).toBeNull()
    expect((await payload.update({ collection: 'users', id: system.id, data: { role: 'editor' } })).role).toBe('editor')
  })

  it('an account with a key switched on cannot be moved off the system role', async () => {
    const system = await payload.create({
      collection: 'users',
      data: { email: 'keyed-system-2@example.test', password: PASSWORD, role: 'system', enableAPIKey: true, apiKey: KEY },
    })
    await expect(payload.update({ collection: 'users', id: system.id, data: { role: 'editor' } })).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/only the system account/i),
    })
  })
})
