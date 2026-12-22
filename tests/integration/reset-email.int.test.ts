import config from '@payload-config'
import { getPayload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

// B-2.4, go-live item 3: a password reset hands the email service one message, to the account's address, carrying
// the admin's reset link with the new token. Locally (no RESEND_API_KEY) the service is Payload's console stand-in;
// with the key it is the Resend adapter of src/lib/email.ts (tests/unit/email.test.ts). Made-up accounts only.
const payload = await getPayload({ config })
const EMAIL = 'reset-me@example.test'

await payload.create({
  collection: 'users',
  data: { email: EMAIL, password: 'reset-password-for-tests-1', role: 'editor' },
  overrideAccess: true,
})

describe('the password-reset email', () => {
  it('the tests never hold an email key (tests/integration/setup.ts removes it)', () => {
    expect(process.env.RESEND_API_KEY).toBeUndefined()
  })

  it('goes to the account, with the reset link for the token just issued', async () => {
    // A stand-in reply, so nothing is ever sent from a test even if a key is set somewhere.
    const send = vi.spyOn(payload.email, 'sendEmail').mockResolvedValue({ id: 'test' })
    const token = await payload.forgotPassword({ collection: 'users', data: { email: EMAIL }, disableEmail: false })
    expect(typeof token).toBe('string')
    expect(send).toHaveBeenCalledTimes(1)
    const message = send.mock.calls[0][0] as { to: string; subject: string; html: string; from: string }
    expect(message.to).toBe(EMAIL)
    expect(message.subject).toMatch(/reset/i)
    expect(message.html).toContain(`/admin/reset/${token}`)
    send.mockRestore()
  })

  it('an address with no account sends nothing and answers the same way', async () => {
    const send = vi.spyOn(payload.email, 'sendEmail').mockResolvedValue({ id: 'test' })
    const token = await payload.forgotPassword({ collection: 'users', data: { email: 'no-such-person@example.test' }, disableEmail: false })
    expect(token).toBeNull()
    expect(send).not.toHaveBeenCalled()
    send.mockRestore()
  })
})
