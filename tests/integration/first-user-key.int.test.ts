import config from '@payload-config'
import { getPayload } from 'payload'
import { describe, expect, it } from 'vitest'

// B-2.4 review fix (go-live item 5): the first account (the "create first user" screen, which skips access checks)
// cannot arrive with an API key either. This file starts on an empty accounts table. Test values only.
const payload = await getPayload({ config })

describe('the first account and API keys', () => {
  it('the first account cannot be created with a key, and nothing is saved', async () => {
    expect((await payload.count({ collection: 'users', overrideAccess: true })).totalDocs).toBe(0)
    await expect(
      payload.create({
        collection: 'users',
        data: { email: 'first@example.test', password: 'long-enough-password-1', role: 'owner', apiKey: 'a-first-user-key-that-is-long-enough' },
      }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only the system account/i) })
    expect((await payload.count({ collection: 'users', overrideAccess: true })).totalDocs).toBe(0)
  })

  it('without a key it is created and becomes the owner', async () => {
    const first = await payload.create({ collection: 'users', data: { email: 'first@example.test', password: 'long-enough-password-1', role: 'sales' } })
    expect(first.role).toBe('owner')
  })
})
