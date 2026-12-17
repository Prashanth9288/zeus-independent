import { addDataAndFileToRequest, type Endpoint, type PayloadRequest } from 'payload'

import { can } from '../../access/roles'
import { confirmEnrolment, disableTwoFactor, resetTwoFactor, startEnrolment } from './service'
import { readLoginCode } from './switch'

// B-2.5: the endpoints behind the two-factor screen, on the users table (/api/users/two-factor/...). A signed-in
// person manages only their own account; only the owner resets someone else's. The importer (system) has no admin
// login, so it cannot enrol. Every answer is no-store.

const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/** The signed-in person, if they are someone who signs in to the admin. */
const person = (req: PayloadRequest) => (req.user && can(req.user.role, 'admin:login') ? req.user : null)

async function body(req: PayloadRequest): Promise<Record<string, unknown>> {
  if (req.data === undefined) await addDataAndFileToRequest(req)
  return req.data && typeof req.data === 'object' ? (req.data as Record<string, unknown>) : {}
}

export const twoFactorEndpoints: Endpoint[] = [
  {
    path: '/two-factor/start',
    method: 'post',
    handler: async (req) => {
      const user = person(req)
      if (!user) return answer(401, { error: 'sign in first' })
      return answer(200, await startEnrolment(req.payload, user.id, req))
    },
  },
  {
    path: '/two-factor/confirm',
    method: 'post',
    handler: async (req) => {
      const user = person(req)
      if (!user) return answer(401, { error: 'sign in first' })
      const { code } = readLoginCode({ twoFactorCode: (await body(req)).code })
      const result = code ? await confirmEnrolment(req.payload, user.id, code, req) : null
      return result ? answer(200, result) : answer(400, { error: 'that code is wrong; start again if it keeps failing' })
    },
  },
  {
    path: '/two-factor/disable',
    method: 'post',
    handler: async (req) => {
      const user = person(req)
      if (!user) return answer(401, { error: 'sign in first' })
      const data = await body(req)
      const proof = readLoginCode({ twoFactorCode: data.code, recoveryCode: data.recoveryCode })
      return (await disableTwoFactor(req.payload, user.id, proof, req))
        ? answer(200, { ok: true })
        : answer(400, { error: 'that code is wrong' })
    },
  },
  {
    path: '/two-factor/reset',
    method: 'post',
    handler: async (req) => {
      if (!can(req.user?.role, 'users:manage')) return answer(403, { error: 'only the owner resets two-factor login' })
      const email = (await body(req)).email
      if (typeof email !== 'string' || email.trim() === '') return answer(400, { error: 'say which account (its email)' })
      const { docs } = await req.payload.find({
        collection: 'users',
        where: { email: { equals: email.trim().toLowerCase() } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
        req,
      })
      if (!docs[0]) return answer(404, { error: 'no account has that email' })
      await resetTwoFactor(req.payload, docs[0].id, req)
      return answer(200, { ok: true })
    },
  },
]
