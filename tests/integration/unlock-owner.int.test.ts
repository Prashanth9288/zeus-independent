import config from '@payload-config'
import { getPayload } from 'payload'
import { describe, expect, it } from 'vitest'

import { totpCode } from '@/auth/two-factor/totp'

import { payloadStore, parseOptions, unlockOwner } from '../../scripts/unlock-owner'

// B-2.4, go-live item 3: the break-glass script against the test database, through the same store main() uses.
// The accounts and passwords are made up.
const payload = await getPayload({ config })
const PASSWORD = 'owner-password-for-tests-1'
const store = payloadStore(payload)
const quiet = () => {}

const make = (email: string, role: 'owner' | 'editor') =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, role }, overrideAccess: true })

const lockOut = (id: number | string) =>
  payload.db.updateOne({
    collection: 'users',
    id,
    data: { loginAttempts: 5, lockUntil: new Date(Date.now() + 10 * 60_000).toISOString() },
  })

const stored = (id: number | string) => payload.db.findOne<Record<string, unknown> & { id: number | string }>({ collection: 'users', where: { id: { equals: id } } })

const signsIn = (email: string, password: string) =>
  payload.login({ collection: 'users', data: { email, password } }).then(
    () => true,
    () => false,
  )

const owner = await make('locked-owner@example.test', 'owner')
const editor = await make('an-editor@example.test', 'editor')

describe('scripts/unlock-owner.ts on the test database', () => {
  it('the locked owner cannot sign in, even with the right password', async () => {
    await lockOut(owner.id)
    expect(await signsIn(owner.email, PASSWORD)).toBe(false)
  })

  it('a dry run changes nothing', async () => {
    const result = await unlockOwner(store, parseOptions(['--email', owner.email, '--new-password']), quiet)
    expect(result.applied).toBe(false)
    expect((await stored(owner.id))?.loginAttempts).toBe(5)
    expect(await signsIn(owner.email, PASSWORD)).toBe(false)
  })

  it('--apply unlocks the owner, who can sign in again with the same password', async () => {
    await unlockOwner(store, parseOptions(['--email', owner.email, '--apply']), quiet)
    const row = await stored(owner.id)
    expect(row?.loginAttempts).toBe(0)
    expect(row?.lockUntil ?? null).toBeNull()
    expect(await signsIn(owner.email, PASSWORD)).toBe(true)
  })

  it('--new-password sets a new password that signs in; the old one no longer does', async () => {
    const lines: string[] = []
    await unlockOwner(store, parseOptions(['--email', owner.email, '--apply', '--new-password']), (l) => lines.push(l), { interactive: true })
    const shown = lines.join('\n').match(/new password: (\S+)/)?.[1]
    expect(shown).toBeDefined()
    expect(await signsIn(owner.email, shown as string)).toBe(true)
    expect(await signsIn(owner.email, PASSWORD)).toBe(false)
    await payload.update({ collection: 'users', id: owner.id, data: { password: PASSWORD }, overrideAccess: true })
  })

  it('--new-two-factor replaces a lost authenticator: with two-factor required, the new key signs in', async () => {
    const previous = process.env.ZI_TWO_FACTOR
    // Runs the script and reads the new key from the one line that shows it, as the owner would from the screen.
    const enrol = async () => {
      let secret = ''
      const lines: string[] = []
      await unlockOwner(
        store,
        parseOptions(['--email', owner.email, '--apply', '--new-two-factor']),
        (l) => {
          lines.push(l)
          secret = l.match(/secret=([A-Z2-7]+)/)?.[1] ?? secret
        },
        { interactive: true, ask: async () => totpCode(secret, Date.now()) },
      )
      return { secret, text: lines.join('\n') }
    }
    const signIn = (code: string) =>
      payload
        .login({ collection: 'users', data: { email: owner.email, password: PASSWORD }, req: { data: { email: owner.email, password: PASSWORD, twoFactorCode: code } } as never })
        .then(
          () => 'signed in',
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        )
    try {
      const lost = await enrol() // the phone the owner then loses
      process.env.ZI_TWO_FACTOR = 'on'
      const fresh = await enrol()
      expect(fresh.text).toMatch(/two-factor is on again/)
      expect(fresh.secret).not.toBe(lost.secret)
      expect((await stored(owner.id))?.twoFactorEnabled).toBe(true)
      // Enrolment used up the current 30-second step, so the next step's code (one step of drift is accepted).
      expect(await signIn(totpCode(lost.secret, Date.now() + 30_000))).toMatch(/code/i)
      expect(await signIn(totpCode(fresh.secret, Date.now() + 30_000))).toBe('signed in')
    } finally {
      if (previous === undefined) delete process.env.ZI_TWO_FACTOR
      else process.env.ZI_TWO_FACTOR = previous
    }
  })

  it('refuses an account that is not an owner and leaves it locked', async () => {
    await lockOut(editor.id)
    await expect(unlockOwner(store, parseOptions(['--email', editor.email, '--apply']), quiet)).rejects.toThrow(/not an owner/)
    expect((await stored(editor.id))?.loginAttempts).toBe(5)
  })

  it('counts the owners, so the second owner can be checked', async () => {
    expect((await unlockOwner(store, parseOptions(['--email', owner.email]), quiet)).owners).toBe(1)
    await make('second-owner@example.test', 'owner')
    expect((await unlockOwner(store, parseOptions(['--email', owner.email]), quiet)).owners).toBe(2)
  })
})
