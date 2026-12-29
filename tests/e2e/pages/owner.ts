// The made-up owner who fills the test database for the browser tests of the pages.
import { randomBytes } from 'node:crypto'

import { useTestDatabase as switchToTestDatabase } from '../page-blocks/test-database'

export type Owner = { email: string; password: string }

/**
 * Makes a new owner straight in the test database and returns the sign-in. The admin's own "first user" page works only
 * while there are no users, and other tests may have made some. The password is made up afresh and never written down.
 */
export async function makeOwner(): Promise<Owner> {
  switchToTestDatabase()
  const { getPayload } = await import('payload')
  const { default: config } = await import('../../../src/payload.config')
  const payload = await getPayload({ config })
  const owner = { email: `owner-${randomBytes(6).toString('hex')}@example.test`, password: randomBytes(24).toString('base64url') }
  await payload.create({ collection: 'users', data: { ...owner, role: 'owner' }, depth: 0, overrideAccess: true })
  return owner
}
