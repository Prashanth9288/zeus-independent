import { describe, expect, it } from 'vitest'

import {
  type AlertContact,
  type AlertStore,
  type AlertWatch,
  type MailMessage,
  type NoteRange,
  alertLinks,
  alertSweepCommand,
  alertToken,
  hashAlertToken,
  readAlertSweepSettings,
  runAlertSweep,
} from '@/server/alerts'

// B-6.6 (PUB-15): the daily check that emails a confirmed contact once when the newest market note of its watch has
// a range other than the one it was last told about. A contact still waiting for confirmation, a watch that is no
// longer live and a watch without a note get nothing; a second run sends nothing more; every alert carries the
// contact's own unsubscribe link; the run is a dry run unless --apply is given and logs counts only.
const SECRET = 'test-secret-for-alert-links-only-0000000000'
const BASE = 'https://zeuskicks.com/apps/zi'
const NOW = new Date('2027-03-10T06:00:00.000Z')

const contact = (id: number, watchId: number, last: NoteRange | null, confirmed = true): AlertContact => ({
  id,
  email: `person${id}@example.test`,
  watchId,
  tokenNonce: `nonce-${id}`,
  tokenHash: hashAlertToken(alertToken(SECRET, `nonce-${id}`)),
  createdAt: '2027-03-01T00:00:00.000Z',
  confirmedAt: confirmed ? '2027-03-01T01:00:00.000Z' : null,
  lastLowUsd: last?.lowUsd ?? null,
  lastHighUsd: last?.highUsd ?? null,
})
const WATCHES: AlertWatch[] = [
  { id: 7, handle: 'fpj-cb', name: 'F.P. Journe CB', path: '/brands/f-p-journe/fpj-cb', live: true },
  { id: 8, handle: 'gone', name: 'Gone One', path: '/brands/f-p-journe/gone', live: false },
  { id: 9, handle: 'quiet', name: 'Quiet One', path: '/brands/f-p-journe/quiet', live: true },
]

function world(contacts: AlertContact[], ranges: Record<number, NoteRange>, { sendFails = false, refuse = '' } = {}) {
  const sent: MailMessage[] = []
  const store: Pick<AlertStore, 'confirmedContacts' | 'newestRanges' | 'watches' | 'markAlerted' | 'rekey'> = {
    async rekey(id, tokenHash) {
      contacts.find((x) => x.id === id)!.tokenHash = tokenHash
    },
    async confirmedContacts(limit) {
      return contacts.filter((c) => c.confirmedAt !== null).slice(0, limit)
    },
    async newestRanges(ids) {
      return new Map(ids.filter((id) => ranges[id]).map((id) => [id, ranges[id]]))
    },
    async watches(ids) {
      return new Map(WATCHES.filter((w) => ids.includes(w.id)).map((w) => [w.id, w]))
    },
    async markAlerted(id, range) {
      const c = contacts.find((x) => x.id === id)!
      c.lastLowUsd = range.lowUsd
      c.lastHighUsd = range.highUsd
    },
  }
  const send = async (m: MailMessage) => {
    if (sendFails || m.to === refuse) return false
    sent.push(m)
    return true
  }
  return { store, send, sent }
}

const run = (w: ReturnType<typeof world>, apply = true, maxPerRun = 200) =>
  runAlertSweep({ store: w.store, send: w.send, base: BASE, secret: SECRET, apply, maxPerRun, now: () => NOW, log: () => {} })

describe('runAlertSweep', () => {
  it('emails a confirmed contact once when the range changed, then nothing on the next run', async () => {
    const contacts = [contact(1, 7, { lowUsd: 10_000, highUsd: 12_000 }), contact(2, 7, { lowUsd: 10_000, highUsd: 13_000 })]
    const w = world(contacts, { 7: { lowUsd: 10_000, highUsd: 13_000 } })
    const first = await run(w)
    expect(first).toMatchObject({ mode: 'apply', contacts: 2, due: 1, sent: 1, failed: 0 })
    expect(w.sent.map((m) => m.to)).toEqual(['person1@example.test'])
    expect(w.sent[0].text).toContain(`${BASE}/brands/f-p-journe/fpj-cb`)
    expect(w.sent[0].text).toContain(alertLinks(BASE, alertToken(SECRET, 'nonce-1')).unsubscribe)
    expect(contacts[0]).toMatchObject({ lastLowUsd: 10_000, lastHighUsd: 13_000 })

    const second = await run(w)
    expect(second).toMatchObject({ due: 0, sent: 0 })
    expect(w.sent).toHaveLength(1)
  })

  it('a first note counts as a change; no note, a watch no longer live, or an unconfirmed request gets nothing', async () => {
    const contacts = [contact(1, 9, null), contact(2, 9, null, false), contact(3, 8, null), contact(4, 7, null)]
    const w = world(contacts, { 9: { lowUsd: 5_000, highUsd: 6_000 }, 8: { lowUsd: 1, highUsd: 2 } })
    const report = await run(w)
    expect(w.sent.map((m) => m.to)).toEqual(['person1@example.test'])
    expect(report).toMatchObject({ contacts: 3, due: 1, sent: 1, skippedNotLive: 1 })
  })

  it('a dry run sends and records nothing', async () => {
    const contacts = [contact(1, 7, { lowUsd: 1, highUsd: 2 })]
    const w = world(contacts, { 7: { lowUsd: 3, highUsd: 4 } })
    const report = await run(w, false)
    expect(report).toMatchObject({ mode: 'dry-run', due: 1, sent: 0 })
    expect(w.sent).toHaveLength(0)
    expect(contacts[0].lastLowUsd).toBe(1)
  })

  it('a failed send records nothing (the next run tries again); three in a row stop the run', async () => {
    const contacts = [1, 2, 3, 4].map((id) => contact(id, 7, { lowUsd: 1, highUsd: 2 }))
    const w = world(contacts, { 7: { lowUsd: 3, highUsd: 4 } }, { sendFails: true })
    const report = await run(w)
    expect(report).toMatchObject({ sent: 0, failed: 3, stopped: true })
    expect(contacts.map((c) => c.lastLowUsd)).toEqual([1, 1, 1, 1])
  })

  it('one address the email service always refuses holds nobody else up', async () => {
    const contacts = [contact(1, 7, null), contact(2, 7, null), contact(3, 7, null)]
    const w = world(contacts, { 7: { lowUsd: 3, highUsd: 4 } }, { refuse: 'person1@example.test' })
    const report = await run(w)
    expect(report).toMatchObject({ sent: 2, failed: 1, stopped: false })
    expect(w.sent.map((m) => m.to)).toEqual(['person2@example.test', 'person3@example.test'])
    expect(contacts[0].lastLowUsd).toBeNull()
  })

  it('sends at most the fixed number per run', async () => {
    const contacts = [1, 2, 3].map((id) => contact(id, 7, null))
    const w = world(contacts, { 7: { lowUsd: 3, highUsd: 4 } })
    const report = await run(w, true, 2)
    expect(report).toMatchObject({ sent: 2, reachedMax: true })
    expect((await run(w, true, 2)).sent).toBe(1)
  })

  it('logs counts only, never an address', async () => {
    const lines: string[] = []
    const w = world([contact(1, 7, null)], { 7: { lowUsd: 3, highUsd: 4 } })
    await runAlertSweep({ store: w.store, send: w.send, base: BASE, secret: SECRET, apply: true, maxPerRun: 200, now: () => NOW, log: (l) => lines.push(l) })
    expect(lines.join('\n')).not.toMatch(/@|person/)
  })
})

describe('the alert command', () => {
  it('is switched off until the owner turns save-and-alert on (AP-40)', () => {
    expect(readAlertSweepSettings({})).toMatchObject({ on: false })
    expect(readAlertSweepSettings({ ZI_SAVE_ALERTS: 'on' })).toMatchObject({ on: false, reason: expect.stringMatching(/PAYLOAD_SECRET/) })
    expect(readAlertSweepSettings({ ZI_SAVE_ALERTS: 'on', PAYLOAD_SECRET: SECRET })).toEqual({ on: true, maxPerRun: 200, secret: SECRET, base: 'http://localhost:3000' })
    expect(readAlertSweepSettings({ ZI_SAVE_ALERTS: 'on', PAYLOAD_SECRET: SECRET, ZI_ALERT_SWEEP_MAX: '5000' })).toMatchObject({ on: false })
  })

  it('exits 3 when switched off, 2 on wrong usage, and sends only with --apply', async () => {
    const env = { ZI_SAVE_ALERTS: 'on', PAYLOAD_SECRET: SECRET, ZI_PUBLIC_URL: BASE }
    const w = world([contact(1, 7, null)], { 7: { lowUsd: 3, highUsd: 4 } })
    const deps = { getStore: async () => w.store, send: w.send, log: () => {}, now: () => NOW }
    expect(await alertSweepCommand([], {}, deps)).toBe(3)
    expect(await alertSweepCommand(['--now'], env, deps)).toBe(2)
    expect(await alertSweepCommand([], env, deps)).toBe(0)
    expect(w.sent).toHaveLength(0)
    expect(await alertSweepCommand(['--apply'], env, deps)).toBe(0)
    expect(w.sent).toHaveLength(1)
  })
})
