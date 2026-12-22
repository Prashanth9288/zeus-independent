import type { Config } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { readEmailSettings, resendAdapter, RESEND_ENDPOINT } from '@/lib/email'
import { authHardeningPlugin, hardenConfig } from '@/plugins/auth-hardening'

// B-2.4, go-live item 3 (AP-20: Resend; the owner creates the account, sets the spend limit and enters the key).
// The key below is made up; no request leaves this file.
const KEY = 're_test_not_a_real_key_0000000000'
const settings = { apiKey: KEY, fromAddress: 'no-reply@example.test', fromName: 'Zeus Independent' }

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('readEmailSettings', () => {
  it('is null without a key, so Payload keeps its console stand-in and sends nothing', () => {
    expect(readEmailSettings({})).toBeNull()
    expect(readEmailSettings({ RESEND_API_KEY: '' })).toBeNull()
    expect(readEmailSettings({ RESEND_API_KEY: '   ' })).toBeNull()
  })

  it('reads the key, the sender address and the sender name', () => {
    expect(
      readEmailSettings({ RESEND_API_KEY: KEY, ZI_EMAIL_FROM_ADDRESS: 'no-reply@example.test', ZI_EMAIL_FROM_NAME: 'ZI Admin' }),
    ).toEqual({ apiKey: KEY, fromAddress: 'no-reply@example.test', fromName: 'ZI Admin' })
  })

  it('names the sender Zeus Independent when no name is set', () => {
    expect(readEmailSettings({ RESEND_API_KEY: KEY, ZI_EMAIL_FROM_ADDRESS: 'no-reply@example.test' })?.fromName).toBe(
      'Zeus Independent',
    )
  })

  it('refuses a key without a sender address, and never repeats the key', () => {
    expect(() => readEmailSettings({ RESEND_API_KEY: KEY })).toThrow(/ZI_EMAIL_FROM_ADDRESS/)
    expect(() => readEmailSettings({ RESEND_API_KEY: KEY, ZI_EMAIL_FROM_ADDRESS: 'not an address' })).toThrow(
      /ZI_EMAIL_FROM_ADDRESS/,
    )
    try {
      readEmailSettings({ RESEND_API_KEY: KEY })
    } catch (error) {
      expect(String(error)).not.toContain(KEY)
    }
  })
})

describe('resendAdapter', () => {
  const logged: string[] = []
  const payload = { logger: { error: (entry: unknown) => logged.push(JSON.stringify(entry)) } }
  const init = (send: typeof fetch) => resendAdapter(settings, send)({ payload: payload as never })

  it('names itself and its default sender', () => {
    const adapter = init(vi.fn())
    expect(adapter.name).toBe('resend')
    expect(adapter.defaultFromAddress).toBe('no-reply@example.test')
    expect(adapter.defaultFromName).toBe('Zeus Independent')
  })

  it('posts the message to Resend with the key as a Bearer token', async () => {
    const send = vi.fn(async () => answer(200, { id: 'email-1' }))
    const result = await init(send as unknown as typeof fetch).sendEmail({
      to: 'owner@example.test',
      subject: 'Reset your password',
      html: '<p>link</p>',
      text: 'link',
    })
    expect(result).toEqual({ id: 'email-1' })
    expect(send).toHaveBeenCalledTimes(1)
    const [url, request] = send.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(RESEND_ENDPOINT)
    expect(RESEND_ENDPOINT).toBe('https://api.resend.com/emails')
    expect(request.method).toBe('POST')
    expect(new Headers(request.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(new Headers(request.headers).get('content-type')).toBe('application/json')
    expect(JSON.parse(String(request.body))).toEqual({
      from: '"Zeus Independent" <no-reply@example.test>',
      to: ['owner@example.test'],
      subject: 'Reset your password',
      html: '<p>link</p>',
      text: 'link',
    })
  })

  it('accepts the address forms Payload passes: a name and address, a list, a reply-to', async () => {
    const send = vi.fn(async () => answer(200, { id: 'email-2' }))
    await init(send as unknown as typeof fetch).sendEmail({
      from: { name: 'ZI Sales', address: 'sales@example.test' },
      to: [{ name: 'A Person', address: 'a@example.test' }, 'b@example.test'],
      replyTo: 'help@example.test',
      subject: 's',
      text: 't',
    })
    const body = JSON.parse(String((send.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.from).toBe('"ZI Sales" <sales@example.test>')
    expect(body.to).toEqual(['"A Person" <a@example.test>', 'b@example.test'])
    expect(body.reply_to).toEqual(['help@example.test'])
    expect(body).not.toHaveProperty('html')
  })

  it('gives up after ten seconds, so a slow Resend never holds a request open', async () => {
    const send = vi.fn(async () => answer(200, { id: 'email-3' }))
    await init(send as unknown as typeof fetch).sendEmail({ to: 'x@example.test', subject: 's', text: 't' })
    const request = (send.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(request.signal).toBeInstanceOf(AbortSignal)
  })

  // A thrown error would answer a reset request for a real address with 500 and one for an unknown address with 200,
  // telling an outsider which addresses have accounts (B-2.4 review). So a failed send is logged, never thrown.
  it('logs a refusal with the reason, never the key or the recipient, and does not throw', async () => {
    logged.length = 0
    const send = vi.fn(async () =>
      answer(403, { statusCode: 403, name: 'validation_error', message: 'The domain is not verified for owner@example.test.' }),
    )
    await expect(init(send as unknown as typeof fetch).sendEmail({ to: 'owner@example.test', subject: 's', text: 't' })).resolves.toEqual({ id: '' })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(/Resend refused the email \(HTTP 403\)/)
    expect(logged[0]).toMatch(/The domain is not verified/)
    expect(logged[0]).not.toContain(KEY)
    expect(logged[0]).not.toContain('owner@example.test')
  })

  it('logs a network failure or a timeout the same way, and does not throw', async () => {
    logged.length = 0
    const send = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    })
    await expect(init(send as unknown as typeof fetch).sendEmail({ to: 'x@example.test', subject: 's', text: 't' })).resolves.toEqual({ id: '' })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(/could not reach Resend/)
    expect(logged[0]).not.toContain(KEY)
  })

  it('refuses a message with nobody to send to, before calling Resend', async () => {
    const send = vi.fn()
    await expect(init(send as unknown as typeof fetch).sendEmail({ subject: 's', text: 't' })).rejects.toThrow(/no recipient/)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('the email service is connected through the sign-in plugin (payload.config.ts stays frozen)', () => {
  const base = { collections: [] } as unknown as Config

  it('connects Resend when the key is set', async () => {
    const out = hardenConfig(base, { RESEND_API_KEY: KEY, ZI_EMAIL_FROM_ADDRESS: 'no-reply@example.test' })
    expect(typeof out.email).toBe('function')
    const adapter = await (out.email as ReturnType<typeof resendAdapter>)({ payload: {} as never })
    expect(adapter.name).toBe('resend')
  })

  it('leaves email unset without a key (local development and the tests)', () => {
    expect(hardenConfig(base, {}).email).toBeUndefined()
  })

  it('keeps the plugin the same function the other plugins list', () => {
    expect((authHardeningPlugin(base) as Config).cookiePrefix).toBe('zi')
  })
})
