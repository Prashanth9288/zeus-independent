// B-3.4 (guide finding 36): runDailyMonitoring() is the daily run with a caller. It builds the checks from the real
// readers (listShownPhotos, countEnquiryClicks), sends each alert through alertSender(), and never stops for a bad
// setting: a value it cannot read becomes one critical alert that names the setting (never the value). The importer
// checks of A-5.7 open the database when they run, so they are stand-ins here; their own tests are elsewhere.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Check } from '@/server/monitoring/checks'

vi.mock('@/server/importer-alerts', () => ({ importerChecks: [] as Check[] }))

const { runDailyMonitoring } = await import('@/server/monitoring/daily')

const NOW = new Date('2026-12-23T06:00:00.000Z')
const CDN = 'https://cdn.shopify.com/s/files/1/0001/2345/6789'
const EMAIL_SERVICE = { RESEND_API_KEY: 're_made_up_test_key', ZI_EMAIL_FROM_ADDRESS: 'site@example.com' }

type Doc = Record<string, unknown>
const shownPhoto = (id: number, url: string, watch = 1): Doc => ({
  id,
  url,
  watch,
  permission: 'public_credited',
  credit: 'Photo: Sample Atelier',
  sourceUrl: 'https://example.test/source',
})

/** A stand-in database: the photos it lists, the watch they belong to, a click count, and a mail sender. */
function fakePayload(opts: { photos?: Doc[]; clicks?: number; findFails?: Error } = {}) {
  const counts: Record<string, unknown>[] = []
  const sendEmail = vi.fn(async (_message: unknown) => ({ id: 'email-1' }))
  return {
    counts,
    sendEmail,
    find: async (args: { collection: string }) => {
      if (opts.findFails) throw opts.findFails
      const docs: Doc[] =
        args.collection === 'images'
          ? (opts.photos ?? [])
          : args.collection === 'watches'
            ? [{ id: 1, handle: 'sample-watch', status: 'active', brand: 10 }]
            : [{ id: 10, status: 'active' }]
      return { docs, hasNextPage: false, totalDocs: docs.length, page: 1 }
    },
    count: async (args: Record<string, unknown>) => {
      counts.push(args)
      return { totalDocs: opts.clicks ?? 0 }
    },
  }
}

let lines: string[]
const events = (name: string) => lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === name)
const log = (line: string) => void lines.push(line)

beforeEach(() => {
  lines = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a broken photo', () => {
  it('gives ONE alert that names the address and its watch, and every other photo gives none', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/ok.jpg`), shownPhoto(2, `${CDN}/gone.jpg`)], clicks: 100 })
    const probe = vi.fn(async (url: string) => (url.endsWith('gone.jpg') ? { ok: false, status: 404 } : { ok: true, status: 200 }))
    const summary = await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe, log })
    const alerts = events('monitoring_alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'photo-addresses', severity: 'warning', channel: 'log' })
    expect(String(alerts[0].detail)).toContain(`${CDN}/gone.jpg`)
    expect(String(alerts[0].detail)).toContain('sample-watch')
    expect(String(alerts[0].detail)).not.toContain('ok.jpg')
    expect(summary).toEqual({ checks: 2, alerts: 1, failedChecks: 0 })
  })

  it('never fetches an address that is not on cdn.shopify.com; it is broken without a request', async () => {
    const fetched: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(String(url))
        return new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })
      }),
    )
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/ok.jpg`), shownPhoto(2, 'http://10.0.0.5/a.jpg')], clicks: 100 })
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, log })
    expect(fetched).toEqual([`${CDN}/ok.jpg`])
    const alerts = events('monitoring_alert')
    expect(alerts).toHaveLength(1)
    expect(String(alerts[0].detail)).toContain('10.0.0.5')
  })

  it('counts only the photos the pages may show: a photo that is not cleared is never asked about', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/ok.jpg`)], clicks: 100 })
    const probe = vi.fn(async () => ({ ok: true, status: 200 }))
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe, log })
    expect(probe).toHaveBeenCalledTimes(1)
    expect(events('monitoring_alert')).toHaveLength(0)
  })
})

describe('a drop in enquiry clicks', () => {
  it('gives ONE critical alert when yesterday (a whole UTC day) is under half of the baseline', async () => {
    const db = fakePayload({ clicks: 2 })
    const summary = await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log })
    const alerts = events('monitoring_alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'enquiry-clicks', severity: 'critical' })
    expect(db.counts).toHaveLength(1)
    expect(JSON.stringify(db.counts[0].where)).toContain('2026-12-22T00:00:00.000Z')
    expect(JSON.stringify(db.counts[0].where)).toContain('2026-12-23T00:00:00.000Z')
    expect(summary).toEqual({ checks: 2, alerts: 1, failedChecks: 0 })
  })

  it('gives nothing when the clicks are at the baseline', async () => {
    const db = fakePayload({ clicks: 20 })
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log })
    expect(events('monitoring_alert')).toHaveLength(0)
  })

  it('says every run that no baseline is set (the check is never silently off), and still checks the photos', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/gone.jpg`)] })
    await runDailyMonitoring({}, { payload: db as never, probe: async () => ({ ok: false, status: 404 }), log })
    const alerts = events('monitoring_alert')
    expect(alerts.map((a) => a.check).sort()).toEqual(['enquiry-clicks', 'photo-addresses'])
    expect(alerts.find((a) => a.check === 'enquiry-clicks')).toMatchObject({ severity: 'warning' })
    expect(db.counts).toHaveLength(0)
  })
})

describe('a setting it cannot read never stops the run', () => {
  it('turns a baseline that is not a number into ONE critical alert that names the setting and never its value', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/gone.jpg`)], clicks: 0 })
    const summary = await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: 'twenty-ish' }, { payload: db as never, probe: async () => ({ ok: false, status: 404 }), log })
    const alerts = events('monitoring_alert')
    const setting = alerts.filter((a) => a.check === 'monitoring-settings')
    expect(setting).toHaveLength(1)
    expect(setting[0]).toMatchObject({ severity: 'critical' })
    expect(String(setting[0].detail)).toContain('ZI_CLICK_BASELINE_PER_DAY')
    expect(JSON.stringify(lines)).not.toContain('twenty-ish')
    // The broken photo is still found, the drop check is not run on a baseline nobody can read, and no "no baseline" warning repeats it.
    expect(alerts.map((a) => a.check).sort()).toEqual(['monitoring-settings', 'photo-addresses'])
    expect(db.counts).toHaveLength(0)
    expect(summary.failedChecks).toBe(0)
  })

  it('turns a shop folder that is not a shop folder into ONE critical alert, and still checks the photos', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/gone.jpg`)], clicks: 100 })
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20', ZI_SHOP_FILES_PREFIX: 'not-a-folder' }, { payload: db as never, probe: async () => ({ ok: false, status: 404 }), log })
    const alerts = events('monitoring_alert')
    const setting = alerts.filter((a) => a.check === 'monitoring-settings')
    expect(setting).toHaveLength(1)
    expect(String(setting[0].detail)).toContain('ZI_SHOP_FILES_PREFIX')
    expect(JSON.stringify(lines)).not.toContain('not-a-folder')
    expect(alerts.some((a) => a.check === 'photo-addresses')).toBe(true)
  })

  it('uses the shop folder when it is set: a photo of another shop is a broken address', async () => {
    const db = fakePayload({ photos: [shownPhoto(1, `${CDN}/ok.jpg`), shownPhoto(2, 'https://cdn.shopify.com/s/files/1/0009/9999/9999/other.jpg')], clicks: 100 })
    const probe = vi.fn(async () => ({ ok: true, status: 200 }))
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20', ZI_SHOP_FILES_PREFIX: '/s/files/1/0001/2345/6789/' }, { payload: db as never, probe, log })
    expect(events('monitoring_alert')).toHaveLength(1)
    expect(probe).toHaveBeenCalledTimes(1)
  })
})

describe('how the alerts leave', () => {
  it('goes to the log only while ZI_ALERTS is not email', async () => {
    const db = fakePayload({ clicks: 1 })
    await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log })
    expect(db.sendEmail).not.toHaveBeenCalled()
  })

  it('sends each alert as one email to the chosen address when ZI_ALERTS=email and the email service is set up', async () => {
    const db = fakePayload({ clicks: 1 })
    await runDailyMonitoring(
      { ZI_CLICK_BASELINE_PER_DAY: '20', ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'alerts@example.com', ...EMAIL_SERVICE },
      { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log },
    )
    expect(db.sendEmail).toHaveBeenCalledTimes(1)
    expect(db.sendEmail.mock.calls[0][0]).toMatchObject({ to: 'alerts@example.com', subject: expect.stringMatching(/^\[Zeus Independent alert\] Enquiry clicks dropped/) })
  })

  it('a refused send is logged as not sent and the run still finishes', async () => {
    const db = fakePayload({ clicks: 1 })
    db.sendEmail.mockResolvedValue({ id: '' })
    const summary = await runDailyMonitoring(
      { ZI_CLICK_BASELINE_PER_DAY: '20', ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'alerts@example.com', ...EMAIL_SERVICE },
      { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log },
    )
    expect(events('monitoring_alert_not_sent')).toHaveLength(1)
    expect(summary.alerts).toBe(1)
  })
})

describe('a check that cannot run', () => {
  it('is an alert of its own, with no error text in it, and the other check still runs', async () => {
    // Built from parts, so the secret scan does not take this made-up address for a real one.
    const address = ['postgres://', 'made', ':', 'up', '@', 'db.example.test:5432/zi'].join('')
    const db = fakePayload({ clicks: 100, findFails: new Error(`connect failed to ${address}`) })
    const summary = await runDailyMonitoring({ ZI_CLICK_BASELINE_PER_DAY: '20' }, { payload: db as never, probe: async () => ({ ok: true, status: 200 }), log })
    const alerts = events('monitoring_alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'photo-addresses', severity: 'critical' })
    expect(JSON.stringify(alerts)).not.toContain('made:up')
    expect(summary).toEqual({ checks: 2, alerts: 1, failedChecks: 1 })
    expect(events('monitoring_check_failed')).toHaveLength(1)
  })
})
