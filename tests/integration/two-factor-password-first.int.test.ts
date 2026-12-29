import config from '@payload-config'
import { getPayload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { confirmEnrolment, startEnrolment } from '@/auth/two-factor/service'
import { totpCode } from '@/auth/two-factor/totp'
import type { User } from '@/payload-types'

// B-1.16 pre-gate finding 5: with two-factor login switched on, a login with a wrong password must get the same
// answer whatever the account: an unknown email, a person who has set two-factor up, a person who has not. Only
// once the password is right does the answer say anything about two-factor. Test accounts and made-up passwords only.
const PASSWORD = 'long-enough-password-1'
const WRONG = 'not-the-password-at-all-9'
const payload = await getPayload({ config })
const previousSwitch = process.env.ZI_TWO_FACTOR

const make = async (email: string, role: User['role']) =>
  (await payload.create({ collection: 'users', data: { email, password: PASSWORD, role } })).id
const enrol = async (id: number) => {
  const { secret } = await startEnrolment(payload, id)
  await confirmEnrolment(payload, id, totpCode(secret, Date.now()))
  return secret
}
const login = (email: string, password: string, extra: Record<string, string> = {}) =>
  payload.login({ collection: 'users', data: { email, password }, req: { data: { email, password, ...extra } } as never })
/** What the person (or a stranger) sees: the error's kind, its HTTP status and its message. */
const answer = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'signed in',
    (error: unknown) => {
      const e = error as { name?: string; status?: number; message?: string }
      return `${e.name} ${e.status} ${e.message}`
    },
  )
const attempts = async (id: number) =>
  Number(((await payload.db.findOne({ collection: 'users', where: { id: { equals: id } } })) as { loginAttempts?: number })
    .loginAttempts ?? 0)

let enrolledId: number
let enrolledSecret: string

beforeAll(async () => {
  enrolledId = await make('enrolled-pwfirst@example.test', 'editor')
  enrolledSecret = await enrol(enrolledId)
  await make('notsetup-pwfirst@example.test', 'sales')
  process.env.ZI_TWO_FACTOR = 'on'
})
afterAll(() => {
  if (previousSwitch === undefined) delete process.env.ZI_TWO_FACTOR
  else process.env.ZI_TWO_FACTOR = previousSwitch
})

describe('with the switch on, a wrong password tells nothing about two-factor', () => {
  it('a wrong password gets one and the same answer for an unknown email, an enrolled person and one not set up', async () => {
    const unknown = await answer(login('nobody-pwfirst@example.test', WRONG))
    expect(unknown).not.toBe('signed in')
    expect(unknown).not.toMatch(/two-factor|code|set it up/i)
    expect(await answer(login('enrolled-pwfirst@example.test', WRONG))).toBe(unknown)
    expect(await answer(login('notsetup-pwfirst@example.test', WRONG))).toBe(unknown)
    // Sending a code (right or wrong) with a wrong password changes nothing either.
    expect(await answer(login('enrolled-pwfirst@example.test', WRONG, { twoFactorCode: '000000' }))).toBe(unknown)
    expect(await answer(login('notsetup-pwfirst@example.test', WRONG, { twoFactorCode: '000000' }))).toBe(unknown)
  })

  it('a wrong password sent with a valid code counts as one failed login and does not use up the code', async () => {
    const before = await attempts(enrolledId)
    const code = totpCode(enrolledSecret, Date.now() + 30_000)
    expect(await answer(login('enrolled-pwfirst@example.test', WRONG, { twoFactorCode: code }))).not.toBe('signed in')
    expect(await attempts(enrolledId)).toBe(before + 1)
    // The code was not spent by the refused login: with the right password it still signs in.
    expect(await answer(login('enrolled-pwfirst@example.test', PASSWORD, { twoFactorCode: code }))).toBe('signed in')
  })

  it('only after the right password does the answer ask for the code, or say it is not set up', async () => {
    expect(await answer(login('enrolled-pwfirst@example.test', PASSWORD))).toMatch(/code/i)
    expect(await answer(login('notsetup-pwfirst@example.test', PASSWORD))).toMatch(/set it up/i)
  })
})
