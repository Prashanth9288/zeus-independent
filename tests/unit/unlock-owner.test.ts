import { describe, expect, it } from 'vitest'

import { makePassword, parseOptions, unlockOwner, type Account, type Deps, type Store } from '../../scripts/unlock-owner'

// B-2.4, go-live item 3: the break-glass script. It unlocks an owner account (and, if asked, gives it a new password
// or enrols it in two-factor again, for a lost phone) when the owner is shut out. A dry run unless --apply is given; on the real database only
// with the owner present (AP-6). Here it runs against a stand-in store, so nothing touches a database.

const NOW = Date.parse('2026-12-22T10:00:00Z')
const OWNER = 'owner@example.test'

function fakeStore(accounts: Account[]) {
  const calls: string[] = []
  const store: Store = {
    async findAccount(email) {
      calls.push(`find ${email}`)
      return accounts.find((a) => a.email === email) ?? null
    },
    async countOwners() {
      return accounts.filter((a) => a.role === 'owner').length
    },
    async unlock(email) {
      calls.push(`unlock ${email}`)
    },
    async setPassword(id) {
      calls.push(`password ${id}`)
    },
    async resetTwoFactor(id) {
      calls.push(`two-factor off ${id}`)
    },
    async startTwoFactor(id) {
      calls.push(`two-factor start ${id}`)
      return { secret: 'NEWSECRETBASE32', uri: 'otpauth://totp/ZI:owner?secret=NEWSECRETBASE32' }
    },
    async confirmTwoFactor(id, code) {
      calls.push(`two-factor confirm ${id} ${code}`)
      return code === '123456' ? ['rc-one', 'rc-two'] : null
    },
  }
  return { store, calls }
}

const locked: Account = {
  id: 1,
  email: OWNER,
  role: 'owner',
  loginAttempts: 5,
  lockUntil: new Date(NOW + 5 * 60_000).toISOString(),
  twoFactorEnabled: true,
}
const second: Account = { id: 2, email: 'second-owner@example.test', role: 'owner' }
const editor: Account = { id: 3, email: 'editor@example.test', role: 'editor' }

const run = async (accounts: Account[], args: string[], deps: Partial<Deps> = {}) => {
  const { store, calls } = fakeStore(accounts)
  const lines: string[] = []
  const result = await unlockOwner(store, parseOptions(args), (l) => lines.push(l), {
    now: NOW,
    makePassword: () => 'generated-password-0123456789',
    interactive: true,
    ask: async () => '123456',
    ...deps,
  })
  return { result, calls, lines, text: lines.join('\n') }
}

describe('parseOptions', () => {
  it('needs exactly one --email; a dry run unless --apply', () => {
    expect(parseOptions(['--email', OWNER])).toEqual({ email: OWNER, apply: false, newPassword: false, newTwoFactor: false })
    expect(parseOptions(['--email', OWNER, '--apply', '--new-password', '--new-two-factor'])).toEqual({
      email: OWNER,
      apply: true,
      newPassword: true,
      newTwoFactor: true,
    })
  })

  it('refuses anything else', () => {
    expect(() => parseOptions([])).toThrow(/--email/)
    expect(() => parseOptions(['--email'])).toThrow(/--email/)
    expect(() => parseOptions(['--email', '--apply'])).toThrow(/--email/)
    expect(() => parseOptions(['--email', OWNER, '--email', 'other@example.test'])).toThrow(/once/)
    expect(() => parseOptions(['--email', OWNER, '--force'])).toThrow(/--force/)
    expect(() => parseOptions(['--email', OWNER, '--apply', '--apply'])).toThrow(/once/)
    // The first version only switched two-factor off, which shuts the owner out once two-factor is required (review).
    expect(() => parseOptions(['--email', OWNER, '--reset-two-factor'])).toThrow(/--reset-two-factor/)
  })
})

describe('dry run (no --apply)', () => {
  it('shows the account as it is and what would change, and changes nothing', async () => {
    const { calls, text, result } = await run([locked, second], ['--email', OWNER, '--new-password', '--new-two-factor'])
    expect(calls).toEqual([`find ${OWNER}`])
    expect(text).toMatch(/locked for 5 more minute/)
    expect(text).toMatch(/5 failed sign-in/)
    expect(text).toMatch(/two-factor on/)
    expect(text).toMatch(/dry run/i)
    expect(text).toMatch(/would unlock/)
    expect(text).toMatch(/would set a new password/)
    expect(text).toMatch(/would enrol two-factor again/)
    expect(text).not.toContain('generated-password')
    expect(result.applied).toBe(false)
  })
})

describe('--apply', () => {
  it('unlocks the account', async () => {
    const { calls, text, result } = await run([locked, second], ['--email', OWNER, '--apply'])
    expect(calls).toEqual([`find ${OWNER}`, `unlock ${OWNER}`])
    expect(text).toMatch(/unlocked/)
    expect(result.applied).toBe(true)
  })

  it('sets a new password only when asked, and shows it once', async () => {
    const { calls, lines } = await run([locked, second], ['--email', OWNER, '--apply', '--new-password'])
    expect(calls).toEqual([`find ${OWNER}`, `unlock ${OWNER}`, 'password 1'])
    expect(lines.filter((l) => l.includes('generated-password-0123456789'))).toHaveLength(1)
  })

  it('enrols two-factor again only when asked: shows the new key once, asks for a code, shows the recovery codes once', async () => {
    const { calls, lines } = await run([locked, second], ['--email', OWNER, '--apply', '--new-two-factor'])
    expect(calls).toEqual([`find ${OWNER}`, `unlock ${OWNER}`, 'two-factor off 1', 'two-factor start 1', 'two-factor confirm 1 123456'])
    expect(lines.filter((l) => l.includes('otpauth://totp/'))).toHaveLength(1)
    expect(lines.filter((l) => l.includes('rc-one'))).toHaveLength(1)
    expect(lines.join('\n')).toMatch(/two-factor is on again/)
  })

  it('a wrong code is asked again, three times at most, and then the run stops with two-factor not on', async () => {
    const asked: string[] = []
    const run3 = run([locked, second], ['--email', OWNER, '--apply', '--new-two-factor'], {
      ask: async (q) => {
        asked.push(q)
        return '000000'
      },
    })
    await expect(run3).rejects.toThrow(/two-factor is not on/)
    expect(asked).toHaveLength(3)
  })

  it('a new password or a new two-factor key is shown only to a person at a terminal, never into a log', async () => {
    for (const flag of ['--new-password', '--new-two-factor']) {
      const { store, calls } = fakeStore([locked, second])
      await expect(
        unlockOwner(store, parseOptions(['--email', OWNER, '--apply', flag]), () => {}, { now: NOW, interactive: false }),
      ).rejects.toThrow(/terminal/)
      expect(calls).toEqual([])
    }
  })
})

describe('refusals', () => {
  it('only an owner account can be opened this way', async () => {
    await expect(run([locked, editor], ['--email', editor.email, '--apply'])).rejects.toThrow(/not an owner/)
  })

  it('an address that is not in the table', async () => {
    await expect(run([locked], ['--email', 'nobody@example.test', '--apply'])).rejects.toThrow(/no account/)
  })

  it('an account the database returns under another address', async () => {
    const { store } = fakeStore([])
    store.findAccount = async () => ({ ...second })
    await expect(unlockOwner(store, parseOptions(['--email', OWNER, '--apply']), () => {}, { now: NOW, makePassword })).rejects.toThrow(
      /another address/,
    )
  })
})

describe('the second owner (so one lock cannot shut everyone out)', () => {
  it('warns while there is only one owner', async () => {
    const { text, result } = await run([locked, editor], ['--email', OWNER])
    expect(result.owners).toBe(1)
    expect(text).toMatch(/only one owner/i)
  })

  it('says nothing more once there are two', async () => {
    const { text, result } = await run([locked, second], ['--email', OWNER])
    expect(result.owners).toBe(2)
    expect(text).not.toMatch(/only one owner/i)
  })
})

describe('makePassword', () => {
  it('is long, varied and different every time', () => {
    const a = makePassword()
    const b = makePassword()
    expect(a.length).toBeGreaterThanOrEqual(24)
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})
