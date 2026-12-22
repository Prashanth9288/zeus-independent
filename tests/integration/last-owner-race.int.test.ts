import config from '@payload-config'
import { getPayload } from 'payload'
import { describe, expect, it } from 'vitest'

// B-2.4, go-live item 6 (Task 7 evidence, list B, item 7): two requests at the same instant must not remove the last
// two owners between them. Each test starts from exactly two owners. Passwords are test values for the test database.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })

const owners = async () =>
  (await payload.find({ collection: 'users', where: { role: { equals: 'owner' } }, overrideAccess: true, limit: 100 })).docs
let n = 0
async function exactlyTwoOwners() {
  for (const extra of (await owners()).slice(2)) await payload.update({ collection: 'users', id: extra.id, data: { role: 'editor' } })
  while ((await owners()).length < 2) {
    await payload.create({ collection: 'users', data: { email: `race-owner-${++n}@example.test`, password: PASSWORD, role: 'owner' } })
  }
  const two = await owners()
  expect(two).toHaveLength(2)
  return two
}
const outcome = (results: PromiseSettledResult<unknown>[]) => results.map((r) => r.status).sort()

describe('the last-owner guard holds against simultaneous requests (go-live item 6)', () => {
  it('two simultaneous demotions: one goes through, the other is refused, one owner is left', async () => {
    const [a, b] = await exactlyTwoOwners()
    const results = await Promise.allSettled([
      payload.update({ collection: 'users', id: a.id, data: { role: 'editor' } }),
      payload.update({ collection: 'users', id: b.id, data: { role: 'editor' } }),
    ])
    expect(outcome(results)).toEqual(['fulfilled', 'rejected'])
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { message: expect.stringMatching(/at least one owner/i) } })
    expect(await owners()).toHaveLength(1)
  })

  it('two simultaneous deletions of the two owners: one owner is left', async () => {
    const [a, b] = await exactlyTwoOwners()
    const results = await Promise.allSettled([
      payload.delete({ collection: 'users', id: a.id }),
      payload.delete({ collection: 'users', id: b.id }),
    ])
    expect(outcome(results)).toEqual(['fulfilled', 'rejected'])
    expect(await owners()).toHaveLength(1)
  })

  it('a demotion and a deletion at the same instant: one owner is left', async () => {
    const [a, b] = await exactlyTwoOwners()
    const results = await Promise.allSettled([
      payload.update({ collection: 'users', id: a.id, data: { role: 'sales' } }),
      payload.delete({ collection: 'users', id: b.id }),
    ])
    expect(outcome(results)).toEqual(['fulfilled', 'rejected'])
    expect(await owners()).toHaveLength(1)
  })
})
