import { describe, expect, it, vi } from 'vitest'

import { resendAdapter } from '@/lib/email'
import { alertEmail, alertToken, confirmationEmail, handleUnsubscribe, hashAlertToken, payloadMailer } from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.6 and B-2.4 (guide finding 71): every recurring alert email carries the one-click unsubscribe headers, so a mail
// program can show its own Unsubscribe button (RFC 2369 and RFC 8058). Resend takes custom headers in the `headers`
// field of its send-email API (its guide "How to Add One-Click Unsubscribe"). The address in the header is the
// unsubscribe link of the email itself, and that link must accept the mail program's POST without anything else.
// Made-up values only; no request leaves this file.
const UNSUBSCRIBE = 'https://shop.example.test/apps/zi/api/save-alert/unsubscribe?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'
const alert = (unsubscribeUrl: string) =>
  alertEmail({ to: 'v@example.test', watchName: 'Sample watch', watchUrl: 'https://shop.example.test/apps/zi/brands/a/b', unsubscribeUrl })

describe('the alert email carries the one-click unsubscribe headers', () => {
  it('names the unsubscribe address and asks for the one-click POST', () => {
    expect(alert(UNSUBSCRIBE).headers).toEqual({
      'List-Unsubscribe': `<${UNSUBSCRIBE}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
  })

  it('leaves the headers out for an address that is not https, so it never promises a link a mail program cannot use', () => {
    expect('headers' in alert('http://localhost:3000/api/save-alert/unsubscribe?token=abc')).toBe(false)
    expect('headers' in alert('ftp://example.test/u')).toBe(false)
    expect('headers' in alert('not an address')).toBe(false)
  })

  it.each([
    ['a closing angle bracket', 'https://example.test/u?token=a>b'],
    ['an opening angle bracket', 'https://example.test/u?token=<a'],
    ['a space', 'https://example.test/u?token=a b'],
    ['a line break', 'https://example.test/u?token=a\r\nBcc: evil@example.test'],
    ['a quote', 'https://example.test/u?token="a"'],
  ])('leaves the headers out when the address holds %s, so a header can never be split or extended', (_what, url) => {
    expect('headers' in alert(url)).toBe(false)
  })

  it('still puts the unsubscribe link in the text and the html of the email', () => {
    const mail = alert(UNSUBSCRIBE)
    expect(mail.text).toContain(UNSUBSCRIBE)
    expect(mail.html).toContain(UNSUBSCRIBE)
  })

  it('leaves the one-time confirmation email without these headers', () => {
    const mail = confirmationEmail({ to: 'v@example.test', watchName: 'Sample watch', links: { confirm: 'https://e.test/c', unsubscribe: UNSUBSCRIBE } })
    expect('headers' in mail).toBe(false)
  })
})

describe('the mailer hands the headers to the email service', () => {
  const base = { to: 'v@example.test', subject: 's', text: 't', html: 'h' }

  it('passes the headers of the message on', async () => {
    const sendEmail = vi.fn(async () => ({ id: 're_1' }))
    const headers = { 'List-Unsubscribe': `<${UNSUBSCRIBE}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    expect(await payloadMailer({ sendEmail } as never)({ ...base, headers })).toBe(true)
    expect(sendEmail).toHaveBeenCalledWith({ ...base, headers })
  })

  it('sends no headers field at all for a message without headers', async () => {
    const sendEmail = vi.fn(async (_message: Record<string, unknown>) => ({ id: 're_1' }))
    await payloadMailer({ sendEmail } as never)(base)
    expect(sendEmail).toHaveBeenCalledWith(base)
    expect(sendEmail.mock.calls[0][0]).not.toHaveProperty('headers')
  })
})

describe('the Resend adapter sends the headers in the `headers` field of its API', () => {
  const settings = { apiKey: 're_test_not_a_real_key_0000000000', fromAddress: 'no-reply@example.test', fromName: 'Zeus Independent' }
  const ok = () => new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
  const sent = async (headers: unknown) => {
    const send = vi.fn(async () => ok())
    const adapter = resendAdapter(settings, send as unknown as typeof fetch)({ payload: { logger: { error: () => undefined } } as never })
    await adapter.sendEmail({ to: 'v@example.test', subject: 's', text: 't', html: 'h', ...(headers === undefined ? {} : { headers }) } as never)
    return JSON.parse((send.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as Record<string, unknown>
  }

  it('posts the headers as an object of text values', async () => {
    const headers = { 'List-Unsubscribe': `<${UNSUBSCRIBE}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    expect((await sent(headers)).headers).toEqual(headers)
  })

  it('has no headers field when the message has none (nothing changes for the password reset email)', async () => {
    expect(await sent(undefined)).not.toHaveProperty('headers')
    expect(await sent({})).not.toHaveProperty('headers')
  })

  it('keeps only safe headers: a name with anything but letters, digits and hyphens, or a value with a line break, is dropped', async () => {
    const body = await sent({
      'List-Unsubscribe': '<https://e.test/u>',
      'X-Bad\r\nBcc': 'evil@example.test',
      'Bcc:': 'evil@example.test',
      'X-Split': 'a\r\nBcc: evil@example.test',
      'X-Number': 5,
      'X-Fine': 'fine',
    })
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<https://e.test/u>', 'X-Fine': 'fine' })
  })

  it('never lets a header change who gets the email or how it is built (To, Cc, Bcc, From, Reply-To, Subject, Content-Type ...)', async () => {
    const body = await sent({
      To: 'evil@example.test',
      cc: 'evil@example.test',
      BCC: 'evil@example.test',
      From: 'evil@example.test',
      'Reply-To': 'evil@example.test',
      Sender: 'evil@example.test',
      Subject: 'changed',
      Date: 'Mon, 01 Jan 2029 00:00:00 +0000',
      'Message-ID': '<1@example.test>',
      'MIME-Version': '2.0',
      'Content-Type': 'text/plain',
      'Content-Transfer-Encoding': 'base64',
      'List-Unsubscribe': '<https://e.test/u>',
    })
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<https://e.test/u>' })
    expect(body.to).toEqual(['v@example.test'])
    expect(body.subject).toBe('s')
  })

  it('ignores headers that are not a plain object (nothing else is ever produced by this app)', async () => {
    expect(await sent([{ key: 'X-A', value: 'b' }])).not.toHaveProperty('headers')
    expect(await sent('List-Unsubscribe: x')).not.toHaveProperty('headers')
  })
})

describe('the unsubscribe address takes a mail program\'s one-click POST (RFC 8058)', () => {
  const TOKEN = alertToken('s'.repeat(40), 'a-made-up-nonce')
  const store = () => {
    const removed: number[] = []
    const fake = {
      // The contact is there until it has been removed once, as in the real table.
      contactByTokenHash: async (hash: string) => (hash === hashAlertToken(TOKEN) && removed.length === 0 ? { id: 7 } : null),
      remove: async (id: number) => void removed.push(id),
    }
    return { fake: fake as never, removed }
  }
  const post = (body: string, contentType = 'application/x-www-form-urlencoded') =>
    new Request(`https://app.example/api/save-alert/unsubscribe?token=${TOKEN}`, { method: 'POST', headers: { 'content-type': contentType }, body })
  const limits = () => ({ limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), tokenLimiter: createRateLimiter({ limit: 100, windowMs: 60_000 }) })

  it('deletes the contact at once, with no cookie, no login and no page in between', async () => {
    const { fake, removed } = store()
    const response = await handleUnsubscribe(post('List-Unsubscribe=One-Click'), { store: fake, ...limits() })
    expect(response.status).toBe(200)
    expect(removed).toEqual([7])
  })

  it('answers 200 again for a second POST, since mail programs may repeat it, and deletes nothing twice', async () => {
    const { fake, removed } = store()
    const twice = { store: fake, ...limits() }
    expect((await handleUnsubscribe(post('List-Unsubscribe=One-Click'), twice)).status).toBe(200)
    expect((await handleUnsubscribe(post('List-Unsubscribe=One-Click'), twice)).status).toBe(200)
    expect(removed).toEqual([7])
  })

  it('still only shows a button for a plain GET, so a scanner opening the link deletes nothing', async () => {
    const { fake, removed } = store()
    const response = await handleUnsubscribe(new Request(`https://app.example/api/save-alert/unsubscribe?token=${TOKEN}`), { store: fake, ...limits() })
    expect(response.status).toBe(200)
    expect(removed).toEqual([])
  })
})
