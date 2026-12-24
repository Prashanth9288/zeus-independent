import {
  APIError,
  AuthenticationError,
  type Access,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeLoginHook,
  type CollectionBeforeOperationHook,
  type CollectionBeforeValidateHook,
  type CollectionConfig,
  type FieldAccess,
  type PayloadRequest,
} from 'payload'

import { sql } from '@payloadcms/db-postgres'

import { passwordProblem } from '../access/password-policy'
import { twoFactorEndpoints } from '../auth/two-factor/endpoints'
import { twoFactorBeforeLogin, twoFactorBeforeOperation } from '../auth/two-factor/service'
import { can, ROLES } from '../access/roles'
import { authCookieSettings } from '../plugins/auth-hardening'
import { checkAuthRequest, createAuthLimits } from '../server/security/auth-limits'
import { clientAddress, limitKey } from '../server/security/client-address'

const LAST_OWNER = 'There must always be at least one owner.'
const KEY_SYSTEM_ONLY = 'Only the system account may have an API key.'
const MIN_API_KEY_LENGTH = 32
const KEY_TOO_SHORT = `An API key must be at least ${MIN_API_KEY_LENGTH} characters long.`

// Only the owner manages people: creating, deleting, unlocking, changing a role, and API keys.
const ownerOnly: Access = ({ req }) => can(req.user?.role, 'users:manage')
const ownerOnlyField: FieldAccess = ({ req }) => can(req.user?.role, 'users:manage')
// B-2.5: fields only server code writes (overrideAccess), never a request.
const nobodyField: FieldAccess = () => false
// The owner reaches every account; everyone else only their own; nobody signed in, none.
const ownerAllOthersOwn: Access = ({ req: { user } }) => {
  if (!user) return false
  return can(user.role, 'users:manage') ? true : { id: { equals: user.id } }
}

// B-2.4 go-live item 6: two requests at the same instant could each count the other owner and both go ahead, leaving
// none. Whoever may remove an owner first takes this lock inside its own transaction, so the second waits until the
// first has finished and then counts what the first left. The lock ends with the transaction.
const OWNER_CHANGE_LOCK = 724_001
type Sessions = { sessions?: Record<string, { db?: { execute(query: unknown): Promise<unknown> } } | undefined> }
async function lockOwnerChanges(req: PayloadRequest): Promise<void> {
  const transaction = req.transactionID ? await req.transactionID : undefined
  const db = transaction ? (req.payload.db as unknown as Sessions).sessions?.[String(transaction)]?.db : undefined
  // Without its own transaction the lock would end at once and protect nothing, so refuse rather than guess.
  if (!db) throw new APIError('An owner can only be changed inside a database transaction.', 500)
  await db.execute(sql`SELECT pg_advisory_xact_lock(${OWNER_CHANGE_LOCK})`)
}

/** The account as stored, read inside the request's transaction, with no read hooks (so the key index is kept). */
const storedAccount = (req: PayloadRequest, id: number | string) =>
  req.payload.db.findOne<{ id: number | string; role?: string | null; apiKeyIndex?: string | null }>({
    collection: 'users',
    req,
    where: { id: { equals: id } },
  })

// B-2.4 go-live item 5: an API key only on the system account, and never a short one. Payload signs a request in from
// the stored key index alone (enableAPIKey is not read), and sets that index in a field hook that runs before this
// collection hook: a string means a key is being set, null means it is being removed, absent means the stored one stays.
async function checkApiKey(data: Record<string, unknown>, originalDoc: { id: number | string; role?: string | null } | undefined, req: PayloadRequest) {
  if (typeof data.apiKey === 'string' && data.apiKey !== '' && data.apiKey.length < MIN_API_KEY_LENGTH) {
    throw new APIError(KEY_TOO_SHORT, 400)
  }
  const role = data.role ?? originalDoc?.role
  if (role === 'system') return
  const keyAfter =
    typeof data.apiKeyIndex === 'string' ||
    (data.apiKeyIndex === undefined && originalDoc !== undefined && Boolean((await storedAccount(req, originalDoc.id))?.apiKeyIndex))
  if (keyAfter) throw new APIError(KEY_SYSTEM_ONLY, 400)
}

const ownersOtherThan = async (req: PayloadRequest, id: number | string): Promise<number> =>
  (
    await req.payload.count({
      collection: 'users',
      overrideAccess: true,
      req,
      where: { and: [{ role: { equals: 'owner' } }, { id: { not_equals: id } }] },
    })
  ).totalDocs

// Create and save: a short password is refused, the first account becomes the owner, and the last
// owner cannot be turned into something else. (A password reset runs this hook too, but with the stored
// account and no password in it, so a reset is checked in beforeOperation below.)
const beforeValidate: CollectionBeforeValidateHook = async ({ data, operation, originalDoc, req }) => {
  if (!data) return data

  const problem = passwordProblem(data.password)
  if (problem) throw new APIError(problem, 400)

  // B-2.4 go-live item 5, before the first-account rule so the "create first user" screen cannot bring a key either.
  await checkApiKey(data, operation === 'update' ? originalDoc : undefined, req)

  if (operation === 'create') {
    const { totalDocs } = await req.payload.count({ collection: 'users', overrideAccess: true, req })
    if (totalDocs === 0) return { ...data, role: 'owner' }
  }

  // Every role change waits for the owner lock and then reads the role as it is now, so two changes at the same
  // instant (a promotion, a demotion, a deletion) are decided one after the other on what the first one left.
  if (operation === 'update' && originalDoc && data.role !== undefined) {
    await lockOwnerChanges(req)
    const now = await storedAccount(req, originalDoc.id)
    if (now?.role === 'owner' && data.role !== 'owner' && (await ownersOtherThan(req, originalDoc.id)) === 0) {
      throw new APIError(LAST_OWNER, 400)
    }
  }
  return data
}

// B-2.4 go-live item 2: sign-in attempts and reset requests from outside are limited (src/server/security/auth-limits.ts).
// These counts live in one server's memory; the per-email reset interval is also kept in the database (forgotPassword
// below), and the five-try lock per account is Payload's own, also in the database.
const authLimits = createAuthLimits()

// The new password of a reset is never passed to beforeValidate (it gets the stored account and no password),
// so the 12-character rule is applied in beforeOperation too, before the reset starts.

const beforeOperation: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if ((operation === 'login' || operation === 'forgotPassword') && req.payloadAPI !== 'local') {
    const email = (args as { data?: { email?: unknown } }).data?.email
    const refused = checkAuthRequest(
      authLimits,
      operation,
      { address: limitKey(clientAddress(req.headers)), email: typeof email === 'string' ? email : '' },
      Date.now(),
    )
    if (refused) throw new APIError(refused.message, refused.status)
  }
  if (operation !== 'resetPassword') return
  const problem = passwordProblem((args as { data?: { password?: unknown } }).data?.password)
  if (problem) throw new APIError(problem, 400)
}

const beforeDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  // As for a role change: wait for the owner lock, then decide on the role as it is now.
  await lockOwnerChanges(req)
  if ((await storedAccount(req, id))?.role === 'owner' && (await ownersOtherThan(req, id)) === 0) {
    throw new APIError(LAST_OWNER, 400)
  }
}

// The importer signs in with its API key, never a password. This runs only after the password was right,
// so it refuses in the same words as a wrong password, which tells nobody that the password was correct.
const beforeLogin: CollectionBeforeLoginHook = ({ req, user }) => {
  if (user.role === 'system') throw new AuthenticationError(req.t)
  return user
}

export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    defaultColumns: ['email', 'role'],
    useAsTitle: 'email',
  },
  // People are changed one at a time. The last-owner rule counts the other owners for one account at a time, so a
  // single request that reached every owner would pass it for each of them and leave none. Payload enforces these
  // two switches for the admin, the REST API and any Local API call that keeps access checks on.
  disableBulkDelete: true,
  disableBulkEdit: true,
  auth: {
    // Five wrong passwords lock the account for ten minutes.
    lockTime: 600_000,
    maxLoginAttempts: 5,
    // For the importer's "system" account only, in practice: the owner switches it on.
    useAPIKey: true,
    // B-2.4 go-live item 1: the sign-in token travels only in its HttpOnly cookie, never in an answer a page script
    // can read; SameSite=Lax, and Secure once the admin has an https address (src/plugins/auth-hardening.ts).
    removeTokenFromResponses: true,
    cookies: authCookieSettings(process.env),
    // B-2.4 go-live item 2: a new reset link for the same account at most once a minute. Payload reserves this in
    // the database (reset_password_requested_at), so it holds on every server instance; a request inside the minute
    // gets the usual answer and no email.
    forgotPassword: { minRequestInterval: 60_000 },
  },
  access: {
    admin: ({ req }) => can(req.user?.role, 'admin:login'),
    create: ownerOnly,
    delete: ownerOnly,
    // The owner sees the whole staff list. Everyone else sees only their own account (owner's decision, 12 Dec 2026).
    read: ownerAllOthersOwn,
    // Payload's default lets any signed-in person unlock any account.
    unlock: ownerOnly,
    // The owner edits anyone. Everyone else edits only their own account (never their role: see the field).
    update: ownerAllOthersOwn,
  },
  fields: [
    {
      name: 'role',
      type: 'select',
      required: true,
      options: ROLES.map((role) => ({ label: role.charAt(0).toUpperCase() + role.slice(1), value: role })),
      access: { create: ownerOnlyField, update: ownerOnlyField },
      // No admin.condition here: Payload skips validating a field it hides, so a required role would stop being
      // required for anything run without a signed-in user. The "create first user" screen shows it, and the
      // first account becomes the owner whatever is chosen.
      admin: {
        description:
          'Owner: everything. Editor: watches, notes, photos and imports. Sales: reads, and looks up a ZI- code. System: the importer, which signs in with its API key only. The first account made on a new system is always the owner.',
      },
    },
    // Payload lets any signed-in person with admin access switch on an API key. Only the owner may.
    // (Overrides the field Payload adds; its read rule, which never shows the key, is kept.)
    {
      name: 'apiKey',
      type: 'text',
      access: { create: ownerOnlyField, update: ownerOnlyField },
    },
    // B-2.5 (decision D4): two-factor login. Only the two-factor endpoints change these (src/auth/two-factor/), never
    // the API or the admin form; the secret (encrypted) and the recovery-code hashes are hidden fields the API never
    // returns. Whether it is required at login is the owner's switch, ZI_TWO_FACTOR=on (off while developing).
    {
      name: 'twoFactorEnabled',
      type: 'checkbox',
      defaultValue: false,
      access: { create: nobodyField, update: nobodyField },
      admin: {
        readOnly: true,
        description: 'Set at /admin/two-factor by the person themself; the owner can reset it there for a lost phone.',
      },
    },
    { name: 'twoFactorSecret', type: 'text', hidden: true, access: { create: nobodyField, update: nobodyField } },
    { name: 'twoFactorPendingSecret', type: 'text', hidden: true, access: { create: nobodyField, update: nobodyField } },
    { name: 'twoFactorLastStep', type: 'number', hidden: true, access: { create: nobodyField, update: nobodyField } },
    { name: 'twoFactorRecoveryCodes', type: 'json', hidden: true, access: { create: nobodyField, update: nobodyField } },
  ],
  endpoints: twoFactorEndpoints,
  hooks: {
    beforeDelete: [beforeDelete],
    beforeLogin: [beforeLogin, twoFactorBeforeLogin],
    beforeOperation: [beforeOperation, twoFactorBeforeOperation],
    beforeValidate: [beforeValidate],
  },
}
