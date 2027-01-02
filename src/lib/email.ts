import type { EmailAdapter, SendEmailOptions } from 'payload'

// B-2.4, go-live item 3: the email service, so a password reset reaches the person (AP-20: Resend; the owner creates
// the account, sets its spend limit and enters the key). It is connected as Payload's email adapter by
// src/plugins/auth-hardening.ts. Without RESEND_API_KEY (this computer, the tests) Payload keeps its console stand-in,
// which sends nothing.

export const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const DEFAULT_FROM_NAME = 'Zeus Independent'

type Env = Record<string, string | undefined>
export type EmailSettings = { apiKey: string; fromAddress: string; fromName: string }

/** The email settings, or null when no key is set. A key without a valid sender address is a setup fault. */
export function readEmailSettings(env: Env): EmailSettings | null {
  const apiKey = (env.RESEND_API_KEY ?? '').trim()
  if (!apiKey) return null
  const fromAddress = (env.ZI_EMAIL_FROM_ADDRESS ?? '').trim()
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(fromAddress)) {
    throw new Error('RESEND_API_KEY is set, so ZI_EMAIL_FROM_ADDRESS must be the sender address (an address on the domain verified in Resend).')
  }
  return { apiKey, fromAddress, fromName: (env.ZI_EMAIL_FROM_NAME ?? '').trim() || DEFAULT_FROM_NAME }
}

type Address = string | { name?: string; address: string }

// A display name is quoted (and any quote or angle bracket in it dropped), so a name can never add another address.
const one = (a: Address): string =>
  typeof a === 'string' ? a : a.name ? `"${a.name.replace(/["<>\\\r\n]/g, '')}" <${a.address}>` : a.address
const list = (value: unknown): string[] =>
  value === undefined || value === null ? [] : (Array.isArray(value) ? value : [value]).map((a) => one(a as Address))

// Extra mail headers (B-6.6, guide finding 71: the alert email's List-Unsubscribe pair). Resend takes them as an object in
// the `headers` field of its send-email API. Only a plain object of text values gets through, with a name of letters,
// digits and hyphens and a value without a line break, so a header can never be split or add a recipient; and the
// headers that decide who gets the email or how it is built stay the adapter's own.
const HEADER_NAME = /^[A-Za-z0-9-]+$/
const OWN_HEADERS = new Set([
  'from', 'to', 'cc', 'bcc', 'reply-to', 'sender', 'subject', 'date', 'message-id', 'mime-version', 'content-type', 'content-transfer-encoding',
])
function safeHeaders(value: unknown): Record<string, string> {
  const kept: Record<string, string> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return kept
  for (const [name, text] of Object.entries(value)) {
    if (!HEADER_NAME.test(name) || OWN_HEADERS.has(name.toLowerCase())) continue
    if (typeof text !== 'string' || /[\r\n]/.test(text)) continue
    kept[name] = text
  }
  return kept
}

export const SEND_TIMEOUT_MS = 10_000

// Resend's reason can name the recipient; the log keeps the reason and drops any address.
const withoutAddresses = (text: string) => text.replace(/[^\s<>"']+@[^\s<>"']+/g, '<address>')

/**
 * Payload's email adapter for Resend's send-email API. `send` is fetch; the tests pass a stand-in.
 *
 * A failed send is logged and never thrown (B-2.4 review). The one caller today is the password reset: an error there
 * would answer a request for an address with an account with 500, and one without with 200, telling an outsider which
 * addresses have accounts. A send also gives up after ten seconds, so a slow Resend never holds a request (and its
 * database connection) open.
 */
export function resendAdapter(settings: EmailSettings, send: typeof fetch = fetch): EmailAdapter<{ id: string }> {
  return ({ payload }) => ({
    name: 'resend',
    defaultFromAddress: settings.fromAddress,
    defaultFromName: settings.fromName,
    async sendEmail(message: SendEmailOptions) {
      const to = list(message.to)
      if (to.length === 0) throw new Error('The email has no recipient; nothing was sent.')
      const body: Record<string, unknown> = {
        from: one((message.from as Address | undefined) ?? { name: settings.fromName, address: settings.fromAddress }),
        to,
        subject: message.subject ?? '',
      }
      if (typeof message.html === 'string') body.html = message.html
      if (typeof message.text === 'string') body.text = message.text
      const cc = list(message.cc)
      const bcc = list(message.bcc)
      const replyTo = list(message.replyTo)
      if (cc.length) body.cc = cc
      if (bcc.length) body.bcc = bcc
      if (replyTo.length) body.reply_to = replyTo
      const headers = safeHeaders(message.headers)
      if (Object.keys(headers).length) body.headers = headers

      const fail = (msg: string) => {
        payload.logger.error({ msg })
        return { id: '' }
      }
      let response: Response
      try {
        response = await send(RESEND_ENDPOINT, {
          method: 'POST',
          headers: { authorization: `Bearer ${settings.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        })
      } catch (error) {
        const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'
        return fail(`The email was not sent: could not reach Resend (${withoutAddresses(reason)}).`)
      }
      const answer = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
      if (!response.ok) {
        // Resend's own reason (for example an unverified domain); the key is never part of the message.
        return fail(`Resend refused the email (HTTP ${response.status}): ${withoutAddresses(answer.message ?? 'no reason given')}`)
      }
      return { id: String(answer.id ?? '') }
    },
  })
}
