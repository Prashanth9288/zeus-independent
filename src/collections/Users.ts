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

import { passwordProblem } from '../access/password-policy'
import { twoFactorEndpoints } from '../auth/two-factor/endpoints'
import { twoFactorBeforeLogin, twoFactorBeforeOperation } from '../auth/two-factor/service'
import { can, ROLES } from '../access/roles'

const LAST_OWNER = 'There must always be at least one owner.'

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

  if (operation === 'create') {
    const { totalDocs } = await req.payload.count({ collection: 'users', overrideAccess: true, req })
    if (totalDocs === 0) return { ...data, role: 'owner' }
  }
  if (
    operation === 'update' &&
    originalDoc?.role === 'owner' &&
    data.role !== undefined &&
    data.role !== 'owner' &&
    (await ownersOtherThan(req, originalDoc.id)) === 0
  ) {
    throw new APIError(LAST_OWNER, 400)
  }
  return data
}

// The new password of a reset is never passed to beforeValidate (it gets the stored account and no password),
// so the 12-character rule is applied here, before the reset starts.
const beforeOperation: CollectionBeforeOperationHook = ({ args, operation }) => {
  if (operation !== 'resetPassword') return
  const problem = passwordProblem((args as { data?: { password?: unknown } }).data?.password)
  if (problem) throw new APIError(problem, 400)
}

const beforeDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const account = await req.payload.findByID({
    collection: 'users', depth: 0, disableErrors: true, id, overrideAccess: true, req,
  })
  if (account?.role === 'owner' && (await ownersOtherThan(req, id)) === 0) throw new APIError(LAST_OWNER, 400)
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
