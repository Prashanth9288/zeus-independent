import { sql } from '@payloadcms/db-postgres'
import {
  APIError,
  type CollectionBeforeLoginHook,
  type CollectionBeforeOperationHook,
  incrementLoginAttempts,
  type Payload,
  type PayloadRequest,
} from 'payload'

import { passwordMatches } from './password'
import { consumeRecoveryCode, generateRecoveryCodes, hashRecoveryCode } from './recovery'
import { isTwoFactorOn, readLoginCode } from './switch'
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp'

// B-2.5 (decision D4, PRD ADM-7): enrolment, switching off, the owner's reset, and the check at login. The secret is
// stored encrypted with the app's secret (payload.encrypt), recovery codes only as keyed hashes, all in hidden fields
// of users that the API never returns and nobody writes through the API (src/collections/Users.ts). Switching it on
// or off goes through payload.update, so the audit log records it (without the hidden fields).

type Id = number | string
type Stored = {
  id: Id
  email?: string
  hash?: string | null
  salt?: string | null
  role?: string
  twoFactorEnabled?: boolean | null
  twoFactorSecret?: string | null
  twoFactorPendingSecret?: string | null
  twoFactorLastStep?: number | null
  twoFactorRecoveryCodes?: unknown
  loginAttempts?: number | null
  lockUntil?: string | null
}

const SIGN_IN_PATH = '/admin/sign-in'

async function stored(payload: Payload, id: Id, req?: PayloadRequest): Promise<Stored> {
  const doc = await payload.db.findOne({ collection: 'users', where: { id: { equals: id } }, ...(req ? { req } : {}) })
  if (!doc) throw new APIError('account not found', 404)
  return doc as unknown as Stored
}

const write = (payload: Payload, id: Id, data: Record<string, unknown>, req?: PayloadRequest) =>
  payload.db.updateOne({ collection: 'users', id, data, ...(req ? { req } : {}) })

const codesOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

const secretOf = (payload: Payload, encrypted: string | null | undefined): string | null => {
  if (!encrypted) return null
  try {
    return payload.decrypt(encrypted)
  } catch {
    return null
  }
}

/** Starts (or restarts) enrolment: a new secret, kept as pending until a code from it is confirmed. */
export async function startEnrolment(payload: Payload, id: Id, req?: PayloadRequest): Promise<{ secret: string; uri: string }> {
  const user = await stored(payload, id, req)
  if (user.twoFactorEnabled) throw new APIError('two-factor login is already on for this account', 409)
  const secret = generateTotpSecret()
  await write(payload, id, { twoFactorPendingSecret: payload.encrypt(secret) }, req)
  return { secret, uri: otpauthUri(secret, user.email ?? String(id)) }
}

/** Confirms enrolment with a code from the new secret: switches it on and returns ten recovery codes, shown once. */
export async function confirmEnrolment(
  payload: Payload,
  id: Id,
  code: string,
  req?: PayloadRequest,
  now = Date.now(),
): Promise<{ recoveryCodes: string[] } | null> {
  const user = await stored(payload, id, req)
  const pending = secretOf(payload, user.twoFactorPendingSecret)
  if (user.twoFactorEnabled || !pending) return null
  const step = verifyTotp(pending, code, now)
  if (step === null) return null
  const recoveryCodes = generateRecoveryCodes()
  await payload.update({
    collection: 'users',
    id,
    data: {
      twoFactorEnabled: true,
      twoFactorSecret: payload.encrypt(pending),
      twoFactorPendingSecret: null,
      twoFactorLastStep: step,
      twoFactorRecoveryCodes: recoveryCodes.map((c) => hashRecoveryCode(c, payload.secret)),
    } as never,
    overrideAccess: true,
    ...(req ? { req } : {}),
  })
  // Sessions opened without the second factor end: from now on this account signs in with a code.
  await endSessions(payload, id, req)
  return { recoveryCodes }
}

const cleared = {
  twoFactorEnabled: false,
  twoFactorSecret: null,
  twoFactorPendingSecret: null,
  twoFactorLastStep: null,
  twoFactorRecoveryCodes: null,
}

/** Switches it off for one's own account; needs a current code or an unused recovery code. A wrong one counts as a
 * failed login, and nothing is tried while the account is locked. Every open session of the account ends. */
export async function disableTwoFactor(
  payload: Payload,
  id: Id,
  proof: { code?: string; recoveryCode?: string },
  req?: PayloadRequest,
  now = Date.now(),
): Promise<boolean> {
  const user = await stored(payload, id, req)
  if (!user.twoFactorEnabled || !secretOf(payload, user.twoFactorSecret) || isLocked(user, now)) return false
  if (!(await prove(payload, user, proof, now))) {
    await countFailure(payload, user)
    return false
  }
  await payload.update({ collection: 'users', id, data: cleared as never, overrideAccess: true, ...(req ? { req } : {}) })
  await endSessions(payload, id, req)
  return true
}

/** The owner's reset for a person who lost their phone and their recovery codes (the caller checks it is the owner). */
export async function resetTwoFactor(payload: Payload, id: Id, req?: PayloadRequest): Promise<void> {
  await payload.update({ collection: 'users', id, data: cleared as never, overrideAccess: true, ...(req ? { req } : {}) })
  await endSessions(payload, id, req)
}

const endSessions = (payload: Payload, id: Id, req?: PayloadRequest) =>
  payload.db.updateOne({ collection: 'users', id, data: { sessions: [] }, ...(req ? { req } : {}) })

const isLocked = (user: Stored, now: number) => !!user.lockUntil && new Date(user.lockUntil).getTime() > now

/** Counts a wrong code as a failed login (Payload's own counter: five lock the account for ten minutes). */
const countFailure = (payload: Payload, user: Stored) =>
  incrementLoginAttempts({ collection: payload.collections.users.config, payload, user: user as never })

type Sql = { drizzle: { execute(query: unknown): Promise<{ rows: unknown[] }> } }
const execute = (payload: Payload, query: unknown) => (payload.db as unknown as Sql).drizzle.execute(query)

/**
 * Whether the proof is valid, using it up in the same single statement: a code's step is stored only if it is after
 * the last one used, a recovery code's hash is removed only if it is still in the list. Each statement commits on its
 * own, outside any transaction, so two requests sending the same code at the same moment cannot both pass.
 */
export async function prove(payload: Payload, user: Stored, proof: { code?: string; recoveryCode?: string }, now: number): Promise<boolean> {
  const secret = secretOf(payload, user.twoFactorSecret)
  if (!secret) return false
  if (proof.code) {
    const step = verifyTotp(secret, proof.code, now, user.twoFactorLastStep)
    if (step === null) return false
    const { rows } = await execute(
      payload,
      sql`UPDATE "users" SET "two_factor_last_step" = ${step}
          WHERE "id" = ${user.id} AND ("two_factor_last_step" IS NULL OR "two_factor_last_step" < ${step})
          RETURNING "id"`,
    )
    return rows.length === 1
  }
  if (proof.recoveryCode) {
    if (consumeRecoveryCode(codesOf(user.twoFactorRecoveryCodes), proof.recoveryCode, payload.secret) === null) return false
    const hash = hashRecoveryCode(proof.recoveryCode, payload.secret)
    const { rows } = await execute(
      payload,
      sql`UPDATE "users" SET "two_factor_recovery_codes" = "two_factor_recovery_codes" - ${hash}::text
          WHERE "id" = ${user.id} AND "two_factor_recovery_codes" @> jsonb_build_array(${hash}::text)
          RETURNING "id"`,
    )
    return rows.length === 1
  }
  return false
}

const PASSED = 'ziTwoFactorPassed'

/**
 * The check at login and at password reset (a beforeOperation hook on users). Payload runs it before it checks the
 * password and before it opens the login's transaction, and Payload later writes the whole account row back from a
 * copy it read at the start of the login; so the code is checked and used up here, before any of that, and a wrong
 * code is refused before anything is written. Does nothing while the switch is off. With it on, at login the password
 * is checked first: a wrong one is left to Payload's usual refusal, so the answer says nothing about two-factor. Then a
 * person must send a valid authenticator code (twoFactorCode) or an unused recovery code (recoveryCode); a person who
 * has not set it up cannot sign in (or reset their password). A wrong code counts as a failed login; nothing is tried
 * while the account is locked (Payload then refuses it as locked). The importer (system) never signs in with a
 * password.
 */
export const twoFactorBeforeOperation: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (!isTwoFactorOn() || (operation !== 'login' && operation !== 'resetPassword')) return args
  const payload = req.payload
  const data = ((args as { data?: Record<string, unknown> }).data ?? {}) as Record<string, unknown>
  const now = Date.now()
  let found: unknown = null
  if (operation === 'login') {
    if (typeof data.email !== 'string' || data.email.trim() === '') return args
    found = await payload.db.findOne({ collection: 'users', where: { email: { equals: data.email.trim().toLowerCase() } } })
  } else {
    if (typeof data.token !== 'string' || data.token === '') return args
    found = await payload.db.findOne({
      collection: 'users',
      where: {
        and: [{ resetPasswordToken: { equals: data.token } }, { resetPasswordExpiration: { greater_than: new Date(now).toISOString() } }],
      },
    })
  }
  // An unknown account or the importer: Payload refuses it as usual (nothing here tells whether an account exists).
  const user = found as Stored | null
  if (!user || user.role === 'system' || isLocked(user, now)) return args
  // A wrong password (B-1.16 finding 5): Payload refuses it with its usual answer and counts it, the same answer as for
  // an unknown email, so nothing tells a stranger which accounts have two-factor set up; no code is checked or used.
  // (A password reset proves itself with the emailed token instead.)
  if (operation === 'login' && !(await passwordMatches(user, data.password))) return args
  if (!user.twoFactorEnabled || !secretOf(payload, user.twoFactorSecret)) {
    throw new APIError('Two-factor login is on and this account has not set it up yet. Ask the owner.', 401)
  }
  const proof = readLoginCode(req.data ?? data)
  if (!proof.code && !proof.recoveryCode) {
    throw new APIError(`Enter the 6-digit code from your authenticator app: sign in at ${SIGN_IN_PATH}.`, 401)
  }
  if (!(await prove(payload, user, proof, now))) {
    await countFailure(payload, user)
    throw new APIError('That two-factor code is wrong or was already used.', 401)
  }
  req.context = { ...(req.context ?? {}), [PASSED]: String(user.id) }
  return args
}

/**
 * A second guard at the moment of signing in (a beforeLogin hook; password reset runs it too): with the switch on, a
 * person is signed in only if the check above passed for this same account in this same request. It writes nothing.
 */
export const twoFactorBeforeLogin: CollectionBeforeLoginHook = ({ req, user }) => {
  if (!isTwoFactorOn() || user?.role === 'system') return user
  if (req.context?.[PASSED] === String(user.id)) return user
  throw new APIError('Two-factor login could not be checked for this sign-in.', 401)
}
