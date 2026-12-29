// @vitest-environment jsdom
// B-6.6 (PUB-15): save a watch and get an email when its market note changes. The save control opens from our own
// enquiry blocks only while the owner has switched it on (AP-40); the consent text is a marked placeholder until counsel
// answers (AP-25). The route takes exactly an email, the consent box and the watch; it refuses a post without consent,
// any extra field and a flood; a new contact is only a request until its owner clicks the link in the confirmation
// email (so nobody can sign a stranger up). Every email carries a working unsubscribe link. Made-up addresses only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnquiryWatch } from '@/domain/whatsapp/links'
import { EnquiryButtons } from '@/features/enquiry'
import {
  ALERT_CONSENT_TEXT,
  ALERT_CONSENT_WORDING_VERSION,
  SaveAlertForm,
  saveAlertEndpoint,
  saveAlertsSwitchedOn,
} from '@/features/save-alerts'
import {
  type AlertContact,
  type AlertStore,
  type AlertWatch,
  type MailMessage,
  type NoteRange,
  alertEmail,
  alertLinks,
  alertToken,
  confirmationEmail,
  handleConfirm,
  handleUnsubscribe,
  hashAlertToken,
  parseSaveAlert,
  rangeChanged,
  recordSaveAlert,
} from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'
import { guardRequest } from '@/server/security/page-guard'

const SECRET = 'test-secret-for-alert-links-only-0000000000'
const BASE = 'https://zeuskicks.com/apps/zi'
const watch: EnquiryWatch = { handle: 'fpj-cb', brandHandle: 'f-p-journe', brandName: 'F.P. Journe', reference: 'CB', title: 'Chronomètre Bleu' }

// ---------------------------------------------------------------------------------------------------------------
// A stand-in store and mailer

const WATCHES: AlertWatch[] = [
  { id: 7, handle: 'fpj-cb', name: 'F.P. Journe CB', path: '/brands/f-p-journe/fpj-cb', live: true },
  { id: 8, handle: 'draft-one', name: 'Draft One', path: '/brands/f-p-journe/draft-one', live: false },
]

function memoryStore(ranges: Record<number, NoteRange> = {}) {
  const contacts: (AlertContact & { emailKey: string; consentAt: string; consentWording: string })[] = []
  let next = 1
  const store: AlertStore = {
    async liveWatch(handle) {
      return WATCHES.find((w) => w.handle === handle && w.live) ?? null
    },
    async addContact(data) {
      if (contacts.some((c) => c.email === data.email && c.watchId === data.watchId)) return null
      const id = next++
      contacts.push({
        id,
        email: data.email,
        emailKey: data.emailKey,
        watchId: data.watchId,
        tokenNonce: data.tokenNonce,
        tokenHash: data.tokenHash,
        consentAt: data.consentAt,
        consentWording: data.consentWording,
        createdAt: data.consentAt,
        confirmedAt: null,
        lastLowUsd: null,
        lastHighUsd: null,
      })
      return id
    },
    async recentRequests(emailKey, since) {
      return contacts.filter((c) => c.emailKey === emailKey && c.createdAt >= since).length
    },
    async rekey(id, tokenHash) {
      contacts.find((c) => c.id === id)!.tokenHash = tokenHash
    },
    async contactByTokenHash(hash) {
      return contacts.find((c) => c.tokenHash === hash) ?? null
    },
    async confirm(id, at, range) {
      const c = contacts.find((x) => x.id === id)!
      c.confirmedAt = at
      c.lastLowUsd = range?.lowUsd ?? null
      c.lastHighUsd = range?.highUsd ?? null
    },
    async remove(id) {
      contacts.splice(
        contacts.findIndex((c) => c.id === id),
        1,
      )
    },
    async newestRanges(ids) {
      return new Map(ids.filter((id) => ranges[id]).map((id) => [id, ranges[id]]))
    },
    async watches(ids) {
      return new Map(WATCHES.filter((w) => ids.includes(w.id)).map((w) => [w.id, w]))
    },
    async confirmedContacts() {
      return contacts.filter((c) => c.confirmedAt !== null)
    },
    async markAlerted(id, range) {
      const c = contacts.find((x) => x.id === id)!
      c.lastLowUsd = range.lowUsd
      c.lastHighUsd = range.highUsd
    },
    async oldContacts() {
      return []
    },
  }
  return { store, contacts }
}

const mailer = (works = true) => {
  const sent: MailMessage[] = []
  return { sent, send: async (message: MailMessage) => (works ? (sent.push(message), true) : false) }
}

const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const valid = { email: 'Visitor@Example.test', consent: true, watch: 'fpj-cb' }
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://app.example/api/save-alert', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://zeuskicks.com', 'x-forwarded-for': '203.0.113.9', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

function setup(options: Partial<Parameters<typeof recordSaveAlert>[1]> = {}, ranges: Record<number, NoteRange> = {}) {
  const { store, contacts } = memoryStore(ranges)
  const mail = mailer()
  let nonce = 0
  const opts = {
    store,
    send: mail.send,
    enabled: true,
    wording: 'placeholder-v0',
    base: BASE,
    secret: SECRET,
    limiter: roomy(),
    floodLimiter: roomy(),
    attemptLimiter: roomy(),
    now: () => Date.parse('2027-03-01T10:00:00.000Z'),
    nonce: () => `nonce-${++nonce}`,
    ...options,
  }
  return { store, contacts, mail, opts, save: (body: unknown, headers?: Record<string, string>) => recordSaveAlert(post(body, headers), opts) }
}

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------------------------------------------

describe('the save control inside our enquiry blocks', () => {
  it('stays hidden while save-and-alert is switched off', () => {
    expect(saveAlertsSwitchedOn({})).toBe(false)
    expect(saveAlertsSwitchedOn({ ZI_SAVE_ALERTS: 'yes' })).toBe(false)
    render(<EnquiryButtons watch={watch} />)
    expect(screen.queryByRole('button', { name: /alert me/i })).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })

  it('appears once switched on and opens the form in place, with only an email and the consent box', () => {
    vi.stubEnv('ZI_SAVE_ALERTS', 'on')
    expect(saveAlertsSwitchedOn()).toBe(true)
    render(<EnquiryButtons watch={watch} />)
    const opener = screen.getByRole('button', { name: /alert me when the market note changes/i })
    expect(screen.queryByRole('form', { name: /market-note alert/i })).toBeNull()
    fireEvent.click(opener)
    const form = screen.getByRole('form', { name: /market-note alert/i })
    expect(form.querySelectorAll('input')).toHaveLength(2)
    expect(screen.getByLabelText(/^email$/i)).toBeTruthy()
    expect(screen.getByLabelText(ALERT_CONSENT_TEXT)).toBeTruthy()
  })

  it('marks the consent text as a placeholder until counsel answers', () => {
    expect(ALERT_CONSENT_TEXT).toMatch(/^PLACEHOLDER, awaiting counsel \(AP-25, AP-40\)/)
    expect(ALERT_CONSENT_WORDING_VERSION).toBe('placeholder-v0')
  })
})

describe('the save form', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(null, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  it('sends nothing until the consent box is ticked', () => {
    render(<SaveAlertForm watch="fpj-cb" />)
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'visitor@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: /save and alert me/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText(/tick the consent box/i)).toBeTruthy()
  })

  it('sends exactly the email, the consent and the watch, then asks the visitor to confirm by email', async () => {
    render(<SaveAlertForm watch="fpj-cb" />)
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: ' visitor@example.test ' } })
    fireEvent.click(screen.getByLabelText(ALERT_CONSENT_TEXT))
    fireEvent.click(screen.getByRole('button', { name: /save and alert me/i }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/check your email/i))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/save-alert')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'visitor@example.test', consent: true, watch: 'fpj-cb' })
  })

  it('goes through the App Proxy on the store, straight to the app elsewhere', () => {
    expect(saveAlertEndpoint('/apps/zi/brands/f-p-journe/fpj-cb')).toBe('/apps/zi/api/save-alert')
    expect(saveAlertEndpoint('/brands/f-p-journe/fpj-cb')).toBe('/api/save-alert')
    expect(saveAlertEndpoint('/apps/zip')).toBe('/api/save-alert')
  })
})

describe('parseSaveAlert', () => {
  it('takes exactly an email, the consent box and a watch handle', () => {
    expect(parseSaveAlert(valid)).toEqual({ ok: true, alert: { email: 'visitor@example.test', watch: 'fpj-cb' } })
    expect(parseSaveAlert({ ...valid, name: 'x' })).toMatchObject({ ok: false })
    expect(parseSaveAlert({ ...valid, consent: false })).toMatchObject({ ok: false, error: expect.stringMatching(/consent/) })
    expect(parseSaveAlert({ email: valid.email, watch: valid.watch })).toMatchObject({ ok: false })
    expect(parseSaveAlert({ ...valid, consent: 'true' })).toMatchObject({ ok: false })
    expect(parseSaveAlert({ ...valid, email: 'not-an-email' })).toMatchObject({ ok: false })
    expect(parseSaveAlert({ ...valid, email: `${'a'.repeat(250)}@x.io` })).toMatchObject({ ok: false })
    expect(parseSaveAlert({ ...valid, watch: '../etc' })).toMatchObject({ ok: false })
    expect(parseSaveAlert([valid])).toMatchObject({ ok: false })
  })
})

describe('POST /api/save-alert', () => {
  it('answers 404 while switched off, and stores and sends nothing', async () => {
    const { save, contacts, mail } = setup({ enabled: false })
    expect((await save(valid)).status).toBe(404)
    expect(contacts).toHaveLength(0)
    expect(mail.sent).toHaveLength(0)
  })

  it('stores a request with the server time and the wording, then emails one confirmation link and an unsubscribe link', async () => {
    const { save, contacts, mail } = setup()
    expect((await save(valid)).status).toBe(201)
    expect(contacts).toHaveLength(1)
    const [c] = contacts
    expect(c).toMatchObject({ email: 'visitor@example.test', watchId: 7, consentAt: '2027-03-01T10:00:00.000Z', consentWording: 'placeholder-v0', confirmedAt: null })
    const token = alertToken(SECRET, c.tokenNonce)
    expect(c.tokenHash).toBe(hashAlertToken(token))
    expect(mail.sent).toHaveLength(1)
    const links = alertLinks(BASE, token)
    expect(mail.sent[0].to).toBe('visitor@example.test')
    expect(mail.sent[0].text).toContain(links.confirm)
    expect(mail.sent[0].text).toContain(links.unsubscribe)
    expect(links.confirm).toBe(`${BASE}/api/save-alert/confirm?token=${token}`)
  })

  it('refuses a post without consent, with an extra field, or for a watch that is not live; stores and sends nothing', async () => {
    const { save, contacts, mail } = setup()
    expect((await save({ ...valid, consent: false })).status).toBe(400)
    expect((await save({ email: valid.email, watch: valid.watch })).status).toBe(400)
    expect((await save({ ...valid, phone: '+15550100' })).status).toBe(400)
    expect((await save({ ...valid, watch: 'draft-one' })).status).toBe(400)
    expect((await save({ ...valid, watch: 'no-such-watch' })).status).toBe(400)
    expect(contacts).toHaveLength(0)
    expect(mail.sent).toHaveLength(0)
  })

  it('refuses another website, a body that is not JSON, and a large body', async () => {
    const { save, contacts } = setup()
    expect((await save(valid, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await save(valid, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await save('{not json')).status).toBe(400)
    expect((await save({ ...valid, email: `${'a'.repeat(3_000)}@example.test` })).status).toBe(413)
    expect(contacts).toHaveLength(0)
  })

  it('a repeat for the same email and watch answers the same, stores nothing new and sends no second email', async () => {
    const { save, contacts, mail } = setup()
    expect((await save(valid)).status).toBe(201)
    expect((await save({ ...valid, email: 'visitor@example.test' })).status).toBe(201)
    expect(contacts).toHaveLength(1)
    expect(mail.sent).toHaveLength(1)
  })

  it('refuses a flood from one visitor and from everybody together', async () => {
    const one = setup({ limiter: createRateLimiter({ limit: 3, windowMs: 600_000 }) })
    const statuses: number[] = []
    for (let i = 0; i < 4; i++) statuses.push((await one.save({ ...valid, email: `v${i}@example.test` })).status)
    expect(statuses).toEqual([201, 201, 201, 429])
    expect(one.contacts).toHaveLength(3)

    const all = setup({ floodLimiter: createRateLimiter({ limit: 2, windowMs: 600_000, maxVisitors: 1 }) })
    const many: number[] = []
    for (let i = 0; i < 3; i++) many.push((await all.save({ ...valid, email: `w${i}@example.test` }, { 'x-forwarded-for': `203.0.113.${20 + i}` })).status)
    expect(many).toEqual([201, 201, 429])
  })

  it('stores one request when a visitor sends several at the same moment and only one is allowed', async () => {
    // All of them pass the first look, before any has been counted; the second look stops the rest.
    const { save, contacts } = setup({ limiter: createRateLimiter({ limit: 1, windowMs: 600_000 }) })
    const answers = await Promise.all([1, 2, 3].map((n) => save({ ...valid, email: `burst${n}@example.test` })))
    expect(answers.map((response) => response.status).sort()).toEqual([201, 429, 429])
    expect(contacts).toHaveLength(1)
  })

  it('a flood of junk is stopped too, before it reaches the database', async () => {
    const { save } = setup({ attemptLimiter: createRateLimiter({ limit: 2, windowMs: 600_000 }) })
    expect((await save({ junk: 1 })).status).toBe(400)
    expect((await save({ junk: 2 })).status).toBe(400)
    expect((await save(valid)).status).toBe(429)
  })

  it('when the confirmation email cannot be sent, keeps no request (so the visitor can try again), with the same answer', async () => {
    const { store, contacts } = memoryStore()
    const broken = mailer(false)
    const base = setup().opts
    const tasks: (() => Promise<void>)[] = []
    const response = await recordSaveAlert(post(valid), { ...base, store, send: broken.send, defer: (task) => void tasks.push(task) })
    expect(response.status).toBe(201)
    await Promise.all(tasks.map((task) => task()))
    expect(contacts).toHaveLength(0)
  })

  it('answers 500 and stores nothing when the link secret is missing', async () => {
    const { save, contacts, mail } = setup({ secret: '' })
    expect((await save(valid)).status).toBe(500)
    expect(contacts).toHaveLength(0)
    expect(mail.sent).toHaveLength(0)
  })
})

describe('confirming and unsubscribing', () => {
  const at = (path: string, token: string, method: 'GET' | 'POST') =>
    new Request(`https://app.example/api/save-alert/${path}?token=${token}`, { method, headers: { 'x-forwarded-for': '203.0.113.9' } })

  async function subscribed(ranges: Record<number, NoteRange> = {}) {
    const s = setup({}, ranges)
    await s.save(valid)
    const token = alertToken(SECRET, s.contacts[0].tokenNonce)
    return { ...s, token }
  }

  it('the confirm link shows a page with a button and changes nothing; the button confirms and records the current range', async () => {
    const { store, contacts, token } = await subscribed({ 7: { lowUsd: 10_000, highUsd: 12_000 } })
    const page = await handleConfirm(at('confirm', token, 'GET'), { store, enabled: true, limiter: roomy() })
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toMatch(/text\/html/)
    const html = await page.text()
    expect(html).toMatch(/<form method="post">/)
    expect(contacts[0].confirmedAt).toBeNull()

    const done = await handleConfirm(at('confirm', token, 'POST'), { store, enabled: true, limiter: roomy(), now: () => Date.parse('2027-03-02T08:00:00.000Z') })
    expect(done.status).toBe(200)
    expect(await done.text()).toMatch(/your alert is on/i)
    expect(contacts[0]).toMatchObject({ confirmedAt: '2027-03-02T08:00:00.000Z', lastLowUsd: 10_000, lastHighUsd: 12_000 })
  })

  it('refuses a link that is not valid, and confirms nothing while switched off', async () => {
    const { store, contacts, token } = await subscribed()
    expect((await handleConfirm(at('confirm', 'short', 'POST'), { store, enabled: true, limiter: roomy() })).status).toBe(400)
    expect((await handleConfirm(at('confirm', alertToken(SECRET, 'other'), 'POST'), { store, enabled: true, limiter: roomy() })).status).toBe(404)
    expect((await handleConfirm(at('confirm', token, 'POST'), { store, enabled: false, limiter: roomy() })).status).toBe(404)
    expect(contacts[0].confirmedAt).toBeNull()
  })

  it('unsubscribing deletes the contact at once, even while switched off; a second click still answers kindly', async () => {
    const { store, contacts, token } = await subscribed()
    const page = await handleUnsubscribe(at('unsubscribe', token, 'GET'), { store, limiter: roomy() })
    expect(await page.text()).toMatch(/<form method="post">/)
    expect(contacts).toHaveLength(1)
    const done = await handleUnsubscribe(at('unsubscribe', token, 'POST'), { store, limiter: roomy() })
    expect(done.status).toBe(200)
    expect(await done.text()).toMatch(/unsubscribed/i)
    expect(contacts).toHaveLength(0)
    expect((await handleUnsubscribe(at('unsubscribe', token, 'POST'), { store, limiter: roomy() })).status).toBe(200)
  })

  it('the pages keep the link out of other sites and out of search engines', async () => {
    const { store, token } = await subscribed()
    const page = await handleUnsubscribe(at('unsubscribe', token, 'GET'), { store, limiter: roomy() })
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')
    expect(page.headers.get('x-robots-tag')).toBe('noindex')
    expect(page.headers.get('cache-control')).toBe('no-store')
  })

  it('refuses a flood of link clicks', async () => {
    const { store, token } = await subscribed()
    const limiter = createRateLimiter({ limit: 2, windowMs: 600_000 })
    await handleUnsubscribe(at('unsubscribe', token, 'GET'), { store, limiter })
    await handleUnsubscribe(at('unsubscribe', token, 'GET'), { store, limiter })
    expect((await handleUnsubscribe(at('unsubscribe', token, 'GET'), { store, limiter })).status).toBe(429)
  })
})

describe('the emails', () => {
  const links = alertLinks(BASE, 'T'.repeat(43))

  it('the confirmation names the watch, carries both links and escapes the name in HTML', () => {
    const mail = confirmationEmail({ to: 'v@example.test', watchName: 'A <b>&</b> B', links })
    expect(mail.subject).toMatch(/confirm/i)
    expect(mail.text).toContain(links.confirm)
    expect(mail.text).toContain(links.unsubscribe)
    expect(mail.html).toContain('A &lt;b&gt;&amp;&lt;/b&gt; B')
    expect(mail.html).not.toContain('<b>&</b>')
  })

  it('the alert links to the watch page and to unsubscribe, and shows no figure', () => {
    const mail = alertEmail({ to: 'v@example.test', watchName: 'F.P. Journe CB', watchUrl: `${BASE}/brands/f-p-journe/fpj-cb`, unsubscribeUrl: links.unsubscribe })
    expect(mail.subject).toMatch(/market note/i)
    expect(mail.text).toContain(`${BASE}/brands/f-p-journe/fpj-cb`)
    expect(mail.text).toContain(links.unsubscribe)
    expect(mail.text).not.toMatch(/\$|USD|\d{4,}/)
  })

  it('the link token comes from the secret and the stored value, and is a fixed shape', () => {
    const token = alertToken(SECRET, 'nonce-1')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(alertToken(SECRET, 'nonce-1')).toBe(token)
    expect(alertToken(`${SECRET}x`, 'nonce-1')).not.toBe(token)
    expect(hashAlertToken(token)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('when a note counts as changed', () => {
  const contact = (lastLowUsd: number | null, lastHighUsd: number | null) => ({ lastLowUsd, lastHighUsd })
  it('a different range, or a first range, is a change; the same range or no note is not', () => {
    expect(rangeChanged(contact(10, 12), { lowUsd: 10, highUsd: 13 })).toBe(true)
    expect(rangeChanged(contact(null, null), { lowUsd: 10, highUsd: 12 })).toBe(true)
    expect(rangeChanged(contact(10, 12), { lowUsd: 10, highUsd: 12 })).toBe(false)
    expect(rangeChanged(contact(10, 12), null)).toBe(false)
    expect(rangeChanged(contact(null, null), { lowUsd: null, highUsd: null })).toBe(false)
  })
})

describe('the request guard', () => {
  it('lets the three save-alert addresses through the App Proxy and still guards the rest of /api', () => {
    const env = { NODE_ENV: 'production', ZI_PAGE_GUARD: 'signature' }
    const go = (pathname: string) =>
      guardRequest({ pathname, rawQuery: 'path_prefix=%2Fapps%2Fzi&signature=x', authorization: null, clientAddress: 'x' }, env, Date.now())
    expect(go('/api/save-alert')).toEqual({ pass: true })
    expect(go('/api/save-alert/confirm')).toEqual({ pass: true })
    expect(go('/api/save-alert/unsubscribe')).toEqual({ pass: true })
    expect(go('/api/save-alert/other')).toMatchObject({ pass: false, status: 403 })
    expect(go('/api/alert-contacts')).toMatchObject({ pass: false, status: 403 })
  })
})
