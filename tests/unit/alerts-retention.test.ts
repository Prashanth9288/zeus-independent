import { describe, expect, it } from 'vitest'

import {
  type AlertContact,
  type AlertStore,
  UNCONFIRMED_DAYS,
  alertRetentionCommand,
  alertToken,
  handleUnsubscribe,
  hashAlertToken,
  readAlertRetentionSettings,
  runAlertRetention,
} from '@/server/alerts'
import { createRateLimiter } from '@/server/leads/rate-limit'

// B-6.6 (PUB-15, AP-25): an alert contact is deleted at once when its owner unsubscribes, and otherwise once it is
// older than the period the owner gives after counsel (AP-25); a request that was never confirmed goes after
// UNCONFIRMED_DAYS. The job is a dry run unless --apply is given, handles a fixed number per run, logs counts only and
// is switched on only after the owner's written yes (ZI_ALERT_RETENTION=on and the period). Made-up addresses only.
const NOW = new Date('2027-06-01T00:00:00.000Z')
const SECRET = 'test-secret-for-alert-links-only-0000000000'
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

type Row = AlertContact & { tokenHash: string }
const row = (id: number, createdDaysAgo: number, confirmed: boolean): Row => ({
  id,
  email: `person${id}@example.test`,
  watchId: 7,
  tokenNonce: `nonce-${id}`,
  tokenHash: hashAlertToken(alertToken(SECRET, `nonce-${id}`)),
  createdAt: daysAgo(createdDaysAgo),
  confirmedAt: confirmed ? daysAgo(createdDaysAgo - 1) : null,
  lastLowUsd: null,
  lastHighUsd: null,
})

function store(rows: Row[], { failOn }: { failOn?: number } = {}) {
  const asked: { createdBefore: string; unconfirmedBefore: string; limit: number }[] = []
  const s: Pick<AlertStore, 'oldContacts' | 'remove' | 'contactByTokenHash'> = {
    async oldContacts(query) {
      asked.push(query)
      // The stand-in answers loosely (as a careless query might): the job checks every row itself.
      return rows.slice(0, query.limit)
    },
    async remove(id) {
      if (id === failOn) throw new Error('database down')
      rows.splice(
        rows.findIndex((r) => r.id === id),
        1,
      )
    },
    async contactByTokenHash(hash) {
      return rows.find((r) => r.tokenHash === hash) ?? null
    },
  }
  return { s, rows, asked }
}

describe('runAlertRetention', () => {
  const sample = () => [row(1, 400, true), row(2, 100, true), row(3, 10, false), row(4, 3, false), row(5, 366, false)]

  it('deletes a contact older than the period and a request never confirmed after the short wait; keeps the rest', async () => {
    const { s, rows, asked } = store(sample())
    const lines: string[] = []
    const report = await runAlertRetention({ store: s, now: () => NOW, periodDays: 365, apply: true, log: (l) => lines.push(l) })
    expect(rows.map((r) => r.id)).toEqual([2, 4])
    expect(report).toMatchObject({ mode: 'apply', listed: 5, dueExpired: 2, dueUnconfirmed: 1, deleted: 3, failed: 0, skippedTooYoung: 2 })
    expect(asked[0]).toMatchObject({ createdBefore: daysAgo(365), unconfirmedBefore: daysAgo(UNCONFIRMED_DAYS) })
    expect(UNCONFIRMED_DAYS).toBe(7)
    // Counts only: never an address or an id.
    expect(lines.join('\n')).not.toMatch(/@|person/)
  })

  it('a dry run deletes nothing and says so', async () => {
    const { s, rows } = store(sample())
    const lines: string[] = []
    const report = await runAlertRetention({ store: s, now: () => NOW, periodDays: 365, apply: false, log: (l) => lines.push(l) })
    expect(rows).toHaveLength(5)
    expect(report).toMatchObject({ mode: 'dry-run', dueExpired: 2, dueUnconfirmed: 1, deleted: 0 })
    expect(lines[0]).toMatch(/dry run: nothing was changed/)
  })

  it('handles at most the fixed number per run, and stops at the first error', async () => {
    const capped = store(sample())
    const report = await runAlertRetention({ store: capped.s, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 2, log: () => {} })
    expect(capped.asked[0].limit).toBe(2)
    expect(report).toMatchObject({ listed: 2, reachedMax: true, deleted: 1 })

    const failing = store(sample(), { failOn: 1 })
    const stopped = await runAlertRetention({ store: failing.s, now: () => NOW, periodDays: 365, apply: true, log: () => {} })
    expect(stopped).toMatchObject({ deleted: 0, failed: 1, stopped: true })
    expect(failing.rows).toHaveLength(5)
  })

  it('refuses a period outside 30 days to 10 years and a maximum outside 1 to 200', async () => {
    const { s } = store(sample())
    await expect(runAlertRetention({ store: s, now: () => NOW, periodDays: 7, apply: true, log: () => {} })).rejects.toThrow()
    await expect(runAlertRetention({ store: s, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 500, log: () => {} })).rejects.toThrow()
  })
})

describe('deleting at once on unsubscribe', () => {
  it('the unsubscribe button removes the contact straight away, whatever its age', async () => {
    const { s, rows } = store([row(1, 0, true), row(2, 0, false)])
    const request = new Request(`https://app.example/api/save-alert/unsubscribe?token=${alertToken(SECRET, 'nonce-1')}`, { method: 'POST' })
    const response = await handleUnsubscribe(request, { store: s as AlertStore, limiter: createRateLimiter({ limit: 10, windowMs: 60_000 }) })
    expect(response.status).toBe(200)
    expect(rows.map((r) => r.id)).toEqual([2])
  })
})

describe('the retention command', () => {
  const on = { ZI_ALERT_RETENTION: 'on', ZI_ALERT_RETENTION_DAYS: '365' }

  it('is switched off until the owner sets it on with a period', () => {
    expect(readAlertRetentionSettings({})).toMatchObject({ on: false })
    expect(readAlertRetentionSettings({ ZI_ALERT_RETENTION_DAYS: '365' })).toMatchObject({ on: false, reason: expect.stringMatching(/switched off/) })
    expect(readAlertRetentionSettings({ ZI_ALERT_RETENTION: 'yes', ZI_ALERT_RETENTION_DAYS: '365' })).toMatchObject({ on: false })
    expect(readAlertRetentionSettings({ ZI_ALERT_RETENTION: 'on' })).toMatchObject({ on: false, reason: expect.stringMatching(/ZI_ALERT_RETENTION_DAYS/) })
    expect(readAlertRetentionSettings(on)).toEqual({ on: true, periodDays: 365, maxPerRun: 50 })
    expect(readAlertRetentionSettings({ ...on, ZI_ALERT_RETENTION_MAX: '999' })).toMatchObject({ on: false })
  })

  it('exits 3 when switched off, 2 on wrong usage, 0 after a dry run, and applies only with --apply', async () => {
    const make = () => store([row(1, 400, true)])
    const quiet = { log: () => {}, now: () => NOW }
    const a = make()
    expect(await alertRetentionCommand([], {}, { getStore: async () => a.s, ...quiet })).toBe(3)
    expect(await alertRetentionCommand(['--force'], on, { getStore: async () => a.s, ...quiet })).toBe(2)
    expect(await alertRetentionCommand([], on, { getStore: async () => a.s, ...quiet })).toBe(0)
    expect(a.rows).toHaveLength(1)
    expect(await alertRetentionCommand(['--apply'], on, { getStore: async () => a.s, ...quiet })).toBe(0)
    expect(a.rows).toHaveLength(0)
    const b = store([row(1, 400, true)], { failOn: 1 })
    expect(await alertRetentionCommand(['--apply'], on, { getStore: async () => b.s, ...quiet })).toBe(1)
  })
})
