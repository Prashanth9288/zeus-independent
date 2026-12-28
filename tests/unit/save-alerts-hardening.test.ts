import { describe, expect, it } from 'vitest'

import {
  type AlertContact,
  type AlertStore,
  type AlertWatch,
  type MailMessage,
  ALERT_REQUESTS_PER_ADDRESS,
  UNCONFIRMED_DAYS,
  alertEmailKey,
  alertToken,
  handleConfirm,
  handleUnsubscribe,
  hashAlertToken,
  payloadMailer,
  recordSaveAlert,
  runAlertSweep,
} from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.6, after the security review: the route cannot be used to fill one inbox with confirmation emails (+tags, other
// watches); its answer does not depend on whether the address is known or the email could be sent (the email goes out
// after the answer); a change of PAYLOAD_SECRET does not break the unsubscribe link in later alerts; a link that matches
// nothing does not claim the address was deleted; an old confirmation link no longer works; a mail stand-in that sends
// nothing does not count as sent; and a shared address (Shopify's proxy) does not lock everybody out of unsubscribing.
const SECRET = 'test-secret-for-alert-links-only-0000000000'
const NEW_SECRET = 'a-different-secret-after-rotation-00000000'
const BASE = 'https://zeuskicks.com/apps/zi'
const NOW = Date.parse('2027-03-01T10:00:00.000Z')
const WATCHES: AlertWatch[] = [7, 9, 11, 13, 15].map((id) => ({ id, handle: `w-${id}`, name: `Watch ${id}`, path: `/brands/b/w-${id}`, live: true }))

type Row = AlertContact & { emailKey: string }
function world() {
  const rows: Row[] = []
  let next = 1
  const store: AlertStore = {
    async liveWatch(handle) {
      return WATCHES.find((w) => w.handle === handle) ?? null
    },
    async addContact(data) {
      if (rows.some((r) => r.email === data.email && r.watchId === data.watchId)) return null
      const id = next++
      rows.push({ id, email: data.email, emailKey: data.emailKey, watchId: data.watchId, tokenNonce: data.tokenNonce, tokenHash: data.tokenHash, createdAt: data.consentAt, confirmedAt: null, lastLowUsd: null, lastHighUsd: null })
      return id
    },
    async recentRequests(emailKey, since) {
      return rows.filter((r) => r.emailKey === emailKey && r.createdAt >= since).length
    },
    async contactByTokenHash(hash) {
      return rows.find((r) => r.tokenHash === hash) ?? null
    },
    async confirm(id, at) {
      rows.find((r) => r.id === id)!.confirmedAt = at
    },
    async remove(id) {
      const at = rows.findIndex((r) => r.id === id)
      if (at >= 0) rows.splice(at, 1)
    },
    async rekey(id, tokenHash) {
      rows.find((r) => r.id === id)!.tokenHash = tokenHash
    },
    async newestRanges(ids) {
      return new Map(ids.map((id) => [id, { lowUsd: 1, highUsd: 2 }]))
    },
    async watches(ids) {
      return new Map(WATCHES.filter((w) => ids.includes(w.id)).map((w) => [w.id, w]))
    },
    async confirmedContacts() {
      return rows.filter((r) => r.confirmedAt !== null)
    },
    async markAlerted(id, range) {
      const r = rows.find((x) => x.id === id)!
      r.lastLowUsd = range.lowUsd
      r.lastHighUsd = range.highUsd
    },
    async oldContacts() {
      return []
    },
  }
  const sent: MailMessage[] = []
  return { store, rows, sent, send: async (m: MailMessage) => (sent.push(m), true) }
}

const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const post = (body: unknown, ip = '203.0.113.9') =>
  new Request('https://app.example/api/save-alert', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://zeuskicks.com', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  })
const options = (w: ReturnType<typeof world>, extra: Partial<Parameters<typeof recordSaveAlert>[1]> = {}) => {
  let n = 0
  return {
    store: w.store,
    send: w.send,
    enabled: true,
    wording: 'placeholder-v0',
    base: BASE,
    secret: SECRET,
    limiter: roomy(),
    floodLimiter: roomy(),
    attemptLimiter: roomy(),
    now: () => NOW,
    nonce: () => `nonce-${++n}`,
    ...extra,
  }
}

describe('one inbox cannot be filled with confirmation emails', () => {
  it('counts an address with its +tag and, for Gmail, without its dots', () => {
    expect(alertEmailKey('Victim+1@Example.test')).toBe('victim@example.test')
    expect(alertEmailKey('v.i.c.t.i.m+x@gmail.com')).toBe('victim@gmail.com')
    expect(alertEmailKey('v.i.c.t.i.m@googlemail.com')).toBe('victim@gmail.com')
    expect(alertEmailKey('first.last@example.test')).toBe('first.last@example.test')
  })

  it('sends at most three confirmations a day to one address, whatever the tag or watch', async () => {
    expect(ALERT_REQUESTS_PER_ADDRESS).toBe(3)
    const w = world()
    const opts = options(w)
    const posts = [
      { email: 'victim+1@example.test', watch: 'w-7' },
      { email: 'victim+2@example.test', watch: 'w-7' },
      { email: 'victim@example.test', watch: 'w-9' },
      { email: 'victim+3@example.test', watch: 'w-11' },
      { email: 'victim@example.test', watch: 'w-13' },
    ]
    const statuses: number[] = []
    for (const p of posts) statuses.push((await recordSaveAlert(post({ ...p, consent: true }, `203.0.113.${statuses.length + 1}`), opts)).status)
    // The same answer every time: nothing tells the sender the limit was reached.
    expect(statuses).toEqual([201, 201, 201, 201, 201])
    expect(w.sent).toHaveLength(3)
    expect(w.rows).toHaveLength(3)

    // A day later the address may ask again.
    const later = await recordSaveAlert(post({ email: 'victim@example.test', watch: 'w-15', consent: true }), { ...opts, now: () => NOW + 86_400_000 + 1 })
    expect(later.status).toBe(201)
    expect(w.sent).toHaveLength(4)
  })
})

describe('the answer does not tell whether the address is known or the email went out', () => {
  it('answers before the email is sent; a failed send keeps no request and still answers 201', async () => {
    const w = world()
    const tasks: (() => Promise<void>)[] = []
    const failing = async () => false
    const opts = options(w, { send: failing, defer: (task) => void tasks.push(task) })
    const response = await recordSaveAlert(post({ email: 'v@example.test', watch: 'w-7', consent: true }), opts)
    expect(response.status).toBe(201)
    expect(w.rows).toHaveLength(1)
    expect(tasks).toHaveLength(1)
    await tasks[0]()
    expect(w.rows).toHaveLength(0)
  })

  it('a repeat answers the same 201 and leaves nothing to send', async () => {
    const w = world()
    const tasks: (() => Promise<void>)[] = []
    const opts = options(w, { defer: (task) => void tasks.push(task) })
    expect((await recordSaveAlert(post({ email: 'v@example.test', watch: 'w-7', consent: true }), opts)).status).toBe(201)
    expect((await recordSaveAlert(post({ email: 'v@example.test', watch: 'w-7', consent: true }), opts)).status).toBe(201)
    expect(tasks).toHaveLength(1)
  })
})

describe('a new PAYLOAD_SECRET does not break unsubscribing', () => {
  it('the next alert carries a link that works, and that link deletes the contact', async () => {
    const w = world()
    await recordSaveAlert(post({ email: 'v@example.test', watch: 'w-7', consent: true }), options(w))
    w.rows[0].confirmedAt = '2027-03-01T11:00:00.000Z'
    await runAlertSweep({ store: w.store, send: w.send, base: BASE, secret: NEW_SECRET, apply: true, log: () => {} })
    const alert = w.sent[w.sent.length - 1]
    const link = alert.text.match(/Unsubscribe: (\S+)/)![1]
    expect(link).toContain(alertToken(NEW_SECRET, w.rows[0].tokenNonce))
    expect(w.rows[0].tokenHash).toBe(hashAlertToken(alertToken(NEW_SECRET, w.rows[0].tokenNonce)))
    const done = await handleUnsubscribe(new Request(link.replace(BASE, 'https://app.example'), { method: 'POST' }), { store: w.store })
    expect(done.status).toBe(200)
    expect(w.rows).toHaveLength(0)
  })

  it('a link that matches nothing does not say the address was deleted', async () => {
    const w = world()
    const response = await handleUnsubscribe(new Request(`https://app.example/api/save-alert/unsubscribe?token=${alertToken(SECRET, 'unknown')}`, { method: 'POST' }), { store: w.store })
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).not.toMatch(/You are unsubscribed/)
    expect(html).toMatch(/not active/i)
  })
})

describe('an old confirmation link', () => {
  it('no longer confirms once the request is older than the unconfirmed wait', async () => {
    const w = world()
    await recordSaveAlert(post({ email: 'v@example.test', watch: 'w-7', consent: true }), options(w))
    const token = alertToken(SECRET, w.rows[0].tokenNonce)
    const click = new Request(`https://app.example/api/save-alert/confirm?token=${token}`, { method: 'POST' })
    const late = NOW + (UNCONFIRMED_DAYS + 1) * 86_400_000
    const response = await handleConfirm(click, { store: w.store, enabled: true, now: () => late })
    expect(response.status).toBe(410)
    expect(w.rows[0].confirmedAt).toBeNull()
  })
})

describe('the mailer', () => {
  it('counts an email as sent only when the service gave it an id', async () => {
    const message = { to: 'v@example.test', subject: 's', text: 't', html: 'h' }
    const result = (value: unknown) => payloadMailer({ sendEmail: async () => value } as never)(message)
    expect(await result({ id: 're_123' })).toBe(true)
    expect(await result({ id: '' })).toBe(false)
    expect(await result(undefined)).toBe(false)
    expect(await payloadMailer({ sendEmail: async () => { throw new Error('down') } } as never)(message)).toBe(false)
  })
})

describe('a shared address does not lock everybody out of the links', () => {
  it('many visitors behind one address can each use their link; one link clicked too often is refused', async () => {
    const w = world()
    const opts = options(w)
    for (let i = 0; i < 40; i++) await recordSaveAlert(post({ email: `p${i}@example.test`, watch: 'w-7', consent: true }), opts)
    const tokenLimiter = createRateLimiter({ limit: 10, windowMs: 600_000 })
    const limiter = createRateLimiter({ limit: 300, windowMs: 600_000 })
    const statuses: number[] = []
    for (const row of [...w.rows]) {
      const request = new Request(`https://app.example/api/save-alert/unsubscribe?token=${alertToken(SECRET, row.tokenNonce)}`, { method: 'POST', headers: { 'x-forwarded-for': '23.227.38.1' } })
      statuses.push((await handleUnsubscribe(request, { store: w.store, limiter, tokenLimiter })).status)
    }
    expect(statuses.every((s) => s === 200)).toBe(true)
    expect(w.rows).toHaveLength(0)

    const one = `https://app.example/api/save-alert/unsubscribe?token=${alertToken(SECRET, 'x')}`
    const repeated: number[] = []
    for (let i = 0; i < 11; i++) repeated.push((await handleUnsubscribe(new Request(one), { store: w.store, limiter, tokenLimiter })).status)
    expect(repeated.slice(0, 10).every((s) => s === 200)).toBe(true)
    expect(repeated[10]).toBe(429)
  })
})
