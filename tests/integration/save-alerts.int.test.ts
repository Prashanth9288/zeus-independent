import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User } from '@/payload-types'
import {
  type MailMessage,
  alertToken,
  handleConfirm,
  handleUnsubscribe,
  payloadAlertStore,
  recordSaveAlert,
  runAlertRetention,
  runAlertSweep,
} from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.6 (PUB-15) on the real tables: a visitor saves a watch, confirms by the emailed link, and gets exactly one
// alert when the watch's market note changes; nothing more on the next run; nothing after unsubscribing (which deletes
// the contact at once). The alert-contacts table is written only by this code: through the API nobody creates or
// edits a row, only the owner and sales read one, the link secret's stored value is never readable, and the audit log
// keeps no address. The retention job removes an old contact. Made-up addresses only.
const payload = await getPayload({ config })
const store = payloadAlertStore(payload)
const SECRET = 'test-secret-for-alert-links-only-0000000000'
const BASE = 'http://localhost:3000'
const PASSWORD = 'long-enough-password-1'
type Actor = User & { collection: 'users' }
const people = {} as Record<'owner' | 'editor' | 'sales', Actor>
const ids: Record<string, number> = {}
const roomy = () => createRateLimiter({ limit: 1_000, windowMs: 60_000 })
const sent: MailMessage[] = []
const send = async (m: MailMessage) => (sent.push(m), true)

const note = (watch: number, lowUsd: number, highUsd: number, date: string) =>
  payload.db.create({
    collection: 'market-notes',
    data: { watch, lowUsd, highUsd, date: `${date}T00:00:00.000Z`, basis: 'dealer_listings', sources: ['https://dealer.example/1', 'https://dealer.example/2', 'https://dealer.example/3'], dataPoints: 3, scope: 'reference' },
  })

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales'] as const) {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-b66@example.test`, password: PASSWORD, role } })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  const brand = (await payload.create({ collection: 'brands', data: { handle: 'b66-house', name: 'B66 House', status: 'active' } as Brand })).id
  for (const [handle, status] of [
    ['b66-live', 'active'],
    ['b66-other', 'active'],
  ] as const) {
    ids[handle] = (await payload.db.create({ collection: 'watches', data: { handle, brand, title: `Title ${handle}`, reference: `REF-${handle}`, status, sourceUrl: 'https://example.com/w' } })).id as number
  }
  await note(ids['b66-live'], 10_000, 12_000, '2026-11-01')
})

const save = (email: string, watch: string) =>
  recordSaveAlert(
    new Request('http://localhost/api/save-alert', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost', 'x-forwarded-for': '203.0.113.66' },
      body: JSON.stringify({ email, consent: true, watch }),
    }),
    { store, send, enabled: true, wording: 'placeholder-v0', base: BASE, secret: SECRET, limiter: roomy(), floodLimiter: roomy(), attemptLimiter: roomy() },
  )
const tokenOf = async (email: string) => {
  const row = (await payload.find({ collection: 'alert-contacts', where: { email: { equals: email } }, overrideAccess: true, depth: 0 })).docs[0] as { tokenNonce: string }
  return alertToken(SECRET, row.tokenNonce)
}
const click = (path: 'confirm' | 'unsubscribe', token: string) =>
  new Request(`http://localhost/api/save-alert/${path}?token=${token}`, { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.66' } })
const sweep = () => runAlertSweep({ store, send, base: BASE, secret: SECRET, apply: true, maxPerRun: 200, log: () => {} })
const contactsFor = async (watch: number) =>
  (await payload.find({ collection: 'alert-contacts', where: { watch: { equals: watch } }, overrideAccess: true, depth: 0 })).docs

describe('save a watch and get one alert when its note changes', () => {
  it('a confirmed contact gets one alert per change, none on the next run, and none after unsubscribing', async () => {
    expect((await save('alert-one@example.test', 'b66-live')).status).toBe(201)
    expect(sent.filter((m) => m.to === 'alert-one@example.test')).toHaveLength(1)
    const token = await tokenOf('alert-one@example.test')

    // Not confirmed yet: no alert even when the note changes.
    await note(ids['b66-live'], 10_500, 12_500, '2026-11-05')
    expect((await sweep()).sent).toBe(0)

    expect((await handleConfirm(click('confirm', token), { store, enabled: true, limiter: roomy() })).status).toBe(200)
    // Confirmed against the newest range: nothing has changed since.
    expect((await sweep()).sent).toBe(0)

    await note(ids['b66-live'], 11_000, 13_000, '2026-11-10')
    const before = sent.length
    expect((await sweep()).sent).toBe(1)
    expect(sent.slice(before).map((m) => m.to)).toEqual(['alert-one@example.test'])
    expect(sent[sent.length - 1].text).toContain(`${BASE}/brands/b66-house/b66-live`)
    expect((await sweep()).sent).toBe(0)

    expect((await handleUnsubscribe(click('unsubscribe', token), { store, limiter: roomy() })).status).toBe(200)
    expect(await contactsFor(ids['b66-live'])).toHaveLength(0)
    await note(ids['b66-live'], 12_000, 14_000, '2026-11-20')
    expect((await sweep()).sent).toBe(0)
  })

  it('one row per email and watch, even when the same request comes twice', async () => {
    expect((await save('twice@example.test', 'b66-other')).status).toBe(201)
    expect((await save('twice@example.test', 'b66-other')).status).toBe(201)
    expect(await contactsFor(ids['b66-other'])).toHaveLength(1)
  })
})

describe('the alert-contacts table', () => {
  it('nobody creates or edits a row through the API; the owner and sales read it, an editor does not', async () => {
    await expect(
      payload.create({ collection: 'alert-contacts', data: { email: 'x@example.test', emailKey: 'x@example.test', watch: ids['b66-live'], tokenNonce: 'n', tokenHash: 'h', consentAt: '2026-11-01T00:00:00.000Z', consentWording: 'w' }, user: people.owner, overrideAccess: false }),
    ).rejects.toMatchObject({ status: 403 })
    const [row] = await contactsFor(ids['b66-other'])
    await expect(payload.update({ collection: 'alert-contacts', id: row.id, data: { email: 'y@example.test' }, user: people.owner, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
    const seen = await payload.find({ collection: 'alert-contacts', user: people.sales, overrideAccess: false, depth: 0 })
    expect(seen.docs.length).toBeGreaterThan(0)
    await expect(payload.find({ collection: 'alert-contacts', user: people.editor, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
  })

  it('never shows the stored link values, even to the owner', async () => {
    const seen = await payload.find({ collection: 'alert-contacts', user: people.owner, overrideAccess: false, depth: 0 })
    for (const doc of seen.docs as unknown as Record<string, unknown>[]) {
      expect(doc.tokenNonce).toBeUndefined()
      expect(doc.tokenHash).toBeUndefined()
    }
  })

  it('the audit log keeps no address', async () => {
    const audit = await payload.find({ collection: 'audit-events', where: { entity: { equals: 'alert-contacts' } }, overrideAccess: true, depth: 0, limit: 100 })
    expect(audit.docs.length).toBeGreaterThan(0)
    expect(JSON.stringify(audit.docs)).not.toMatch(/@example\.test|nonce|[0-9a-f]{64}/)
  })

  it('the retention job deletes a contact older than its period', async () => {
    const later = new Date(Date.now() + 400 * 86_400_000)
    const report = await runAlertRetention({ store, now: () => later, periodDays: 365, apply: true, log: () => {} })
    expect(report.deleted).toBeGreaterThan(0)
    expect(await contactsFor(ids['b66-other'])).toHaveLength(0)
  })
})
