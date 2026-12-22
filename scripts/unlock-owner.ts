/**
 * B-2.4, go-live item 3: the break-glass script, for when an owner is shut out of the admin.
 *
 *   pnpm tsx scripts/unlock-owner.ts --email <owner address>                (dry run: shows the account, changes nothing)
 *   pnpm tsx scripts/unlock-owner.ts --email <owner address> --apply        (unlocks it: failed tries back to 0)
 *   ... --apply --new-password      also sets a new password, shown once on the screen
 *   ... --apply --new-two-factor    lost phone: enrols two-factor again on the spot (shows the new key once, asks for one
 *                                   code from it, then shows the ten recovery codes once)
 *
 * On the real database only in the owner's own window, with the owner present (AP-6). A new password or two-factor key
 * is shown only to a person at a terminal, never into a log file or a hosting log. Only an owner account can be opened
 * this way; any other account is refused, and so is any argument not listed above. The new password and the two-factor
 * change go through Payload, so the audit log records them; the unlock itself is Payload's own counter reset, which
 * the audit log does not see. The run also counts the owners and warns while there is only one: a second owner account
 * (AP-20: the owner's own second account) means one lock can never shut everyone out.
 */

import { randomBytes } from 'node:crypto'

export type Id = number | string
export type Account = {
  id: Id
  email: string
  role: string
  loginAttempts?: number | null
  lockUntil?: string | null
  twoFactorEnabled?: boolean | null
}

/** What the script needs from the database; payloadStore() below is the real one. */
export type Store = {
  findAccount(email: string): Promise<Account | null>
  countOwners(): Promise<number>
  unlock(email: string): Promise<void>
  setPassword(id: Id, password: string): Promise<void>
  resetTwoFactor(id: Id): Promise<void>
  startTwoFactor(id: Id): Promise<{ secret: string; uri: string }>
  confirmTwoFactor(id: Id, code: string): Promise<string[] | null>
}

export type Options = { email: string; apply: boolean; newPassword: boolean; newTwoFactor: boolean }

const FLAGS = { '--apply': 'apply', '--new-password': 'newPassword', '--new-two-factor': 'newTwoFactor' } as const

export function parseOptions(args: readonly string[]): Options {
  const options: Options = { email: '', apply: false, newPassword: false, newTwoFactor: false }
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (seen.has(arg)) throw new Error(`refused: ${arg} may be given only once`)
    seen.add(arg)
    if (arg === '--email') {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error('refused: --email needs the owner address after it')
      options.email = value.trim().toLowerCase()
    } else if (arg in FLAGS) {
      options[FLAGS[arg as keyof typeof FLAGS]] = true
    } else {
      throw new Error(`refused: unknown argument ${JSON.stringify(arg)} (only --email, --apply, --new-password, --new-two-factor)`)
    }
  }
  if (!options.email) throw new Error('refused: give the owner address with --email')
  return options
}

/** A new password: 24 characters from 18 random bytes. */
export function makePassword(): string {
  return randomBytes(18).toString('base64url')
}

const lockText = (account: Account, now: number) => {
  const until = account.lockUntil ? Date.parse(account.lockUntil) : NaN
  return until > now ? `locked for ${Math.ceil((until - now) / 60_000)} more minute(s)` : 'not locked'
}

export type Deps = {
  now: number
  makePassword: () => string
  /** Whether a person is at a terminal; a password or a two-factor key is never shown otherwise. */
  interactive: boolean
  /** Asks the person at the terminal; returns what they typed. */
  ask: (question: string) => Promise<string>
}

const CODE_TRIES = 3

export async function unlockOwner(
  store: Store,
  options: Options,
  log: (line: string) => void = console.log,
  deps: Partial<Deps> = {},
): Promise<{ applied: boolean; owners: number; account: Account }> {
  const { now = Date.now(), makePassword: newPassword = makePassword, interactive = false } = deps
  const ask = deps.ask ?? (async () => '')
  if (options.apply && (options.newPassword || options.newTwoFactor) && !interactive) {
    throw new Error('refused, nothing changed: a new password or two-factor key is shown only to a person at a terminal (run it in your own window)')
  }
  const account = await store.findAccount(options.email)
  if (!account) throw new Error(`refused, nothing changed: no account has the address ${options.email}`)
  if (account.email.toLowerCase() !== options.email) throw new Error('refused, nothing changed: the database returned an account with another address')
  if (account.role !== 'owner') throw new Error(`refused, nothing changed: ${options.email} is not an owner account`)

  const owners = await store.countOwners()
  log(`account ${account.id} (${account.email}, owner): ${lockText(account, now)}, ${account.loginAttempts ?? 0} failed sign-in(s), two-factor ${account.twoFactorEnabled ? 'on' : 'off'}`)
  log(`owner accounts: ${owners}`)
  if (owners < 2) log('warning: only one owner account. Create the second owner (the owner\'s own second account, AP-20) so one lock cannot shut everyone out.')

  const plan = ['unlock it (failed sign-ins back to 0)']
  if (options.newPassword) plan.push('set a new password')
  if (options.newTwoFactor) plan.push('enrol two-factor again with a new key')
  if (!options.apply) {
    log(`dry run: would ${plan.join(', would ')}. Nothing changed; run again with --apply to do it.`)
    return { applied: false, owners, account }
  }

  await store.unlock(account.email)
  log('unlocked')
  if (options.newPassword) {
    const password = newPassword()
    await store.setPassword(account.id, password)
    log(`new password: ${password}`)
    log('It is shown only this once. Sign in with it now and change it in the admin.')
  }
  if (options.newTwoFactor) {
    // The old key is on the lost phone: it is removed, and a new one is enrolled and confirmed with a code from it, so
    // the owner can sign in again even while two-factor is required (ZI_TWO_FACTOR=on).
    await store.resetTwoFactor(account.id)
    const { uri } = await store.startTwoFactor(account.id)
    log(`Add this key to your authenticator app (shown only this once): ${uri}`)
    let recoveryCodes: string[] | null = null
    for (let tries = 0; tries < CODE_TRIES && !recoveryCodes; tries++) {
      const code = (await ask('Type the 6-digit code your app now shows: ')).trim()
      recoveryCodes = await store.confirmTwoFactor(account.id, code)
      if (!recoveryCodes) log('That code did not match.')
    }
    if (!recoveryCodes) {
      throw new Error('stopped: no code matched, so two-factor is not on for this account. Run --new-two-factor again.')
    }
    log('two-factor is on again. Your ten recovery codes, each usable once (shown only this once; keep them offline):')
    log(recoveryCodes.join('  '))
  }
  return { applied: true, owners, account }
}

type PayloadLike = import('payload').Payload

/** The real store: Payload's local API, with access checks off (the script runs on the server, by the owner). */
export function payloadStore(payload: PayloadLike): Store {
  return {
    async findAccount(email) {
      const { docs } = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 2, depth: 0, overrideAccess: true, showHiddenFields: true })
      if (docs.length > 1) throw new Error('refused, nothing changed: more than one account has this address')
      return (docs[0] as unknown as Account | undefined) ?? null
    },
    async countOwners() {
      return (await payload.count({ collection: 'users', where: { role: { equals: 'owner' } }, overrideAccess: true })).totalDocs
    },
    async unlock(email) {
      // Payload's type asks for a password too, but unlock reads only the address (payload 3.95, unlock.js).
      await payload.unlock({ collection: 'users', data: { email } as { email: string; password: string }, overrideAccess: true })
    },
    async setPassword(id, password) {
      await payload.update({ collection: 'users', id, data: { password }, overrideAccess: true })
    },
    async resetTwoFactor(id) {
      const { resetTwoFactor } = await import('../src/auth/two-factor/service')
      await resetTwoFactor(payload, id as never)
    },
    async startTwoFactor(id) {
      const { startEnrolment } = await import('../src/auth/two-factor/service')
      return startEnrolment(payload, id as never)
    },
    async confirmTwoFactor(id, code) {
      const { confirmEnrolment } = await import('../src/auth/two-factor/service')
      return (await confirmEnrolment(payload, id as never, code))?.recoveryCodes ?? null
    },
  }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2))
  await import('dotenv/config')
  const { getPayload } = await import('payload')
  const { default: config } = await import('../src/payload.config')
  const payload = await getPayload({ config })
  const { createInterface } = await import('node:readline/promises')
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    await unlockOwner(payloadStore(payload), options, console.log, {
      interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
      ask: (question) => terminal.question(question),
    })
  } finally {
    terminal.close()
    await payload.destroy()
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/unlock-owner.ts')
if (runDirectly) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    },
  )
}
