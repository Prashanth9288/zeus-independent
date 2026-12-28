import { describe, expect, it, vi } from 'vitest'

import type { Alert, Check } from '@/server/monitoring/checks'
import { importerChecks } from '@/server/importer-alerts'
import { createChecks } from '@/server/monitoring/checks'
import { clickDropCheck, readClickBaseline } from '@/server/monitoring/click-drop'
import { formatLogLine, redact } from '@/server/monitoring/log'
import { alertSender, emailNotifier, logNotifier, readAlertChannel, selectNotifier, sendAlert } from '@/server/monitoring/notify'
import { PROBE_TIMEOUT_MS, photoAddressCheck, probePhoto } from '@/server/monitoring/photo-addresses'
import { MAX_ALERTS_PER_RUN, runChecks } from '@/server/monitoring/run'

// B-3.4 (NFR Observability): the daily checks and the one alert sender. Every address and count here is made up; no
// test reaches the network or sends an email.

const NOW = new Date('2026-12-23T06:00:00Z')
const photo = (url: string, watch = 'sample-watch') => ({ url, watch })

describe('the structured log line', () => {
  it('is one JSON line with the time, level and event first', () => {
    const line = formatLogLine('warn', 'monitoring_alert', { check: 'photo-addresses', count: 2 }, NOW)
    expect(line).not.toContain('\n')
    expect(JSON.parse(line)).toEqual({ time: NOW.toISOString(), level: 'warn', event: 'monitoring_alert', check: 'photo-addresses', count: 2 })
    expect(Object.keys(JSON.parse(line)).slice(0, 3)).toEqual(['time', 'level', 'event'])
  })
  it('never carries an email address or a long digit run (a phone number)', () => {
    const line = formatLogLine('error', 'x', { detail: 'sent to owner@example.com and +91 90000 00000' }, NOW)
    expect(line).not.toContain('owner@example.com')
    expect(line).not.toMatch(/90000/)
  })
  it('cuts a very long text before cleaning it, so cleaning stays fast', () => {
    const started = Date.now()
    const out = redact('x'.repeat(50_000))
    expect(Date.now() - started).toBeLessThan(500)
    expect(out.length).toBeLessThanOrEqual(2_100)
  })
  it('keeps every line of a long alert: each line is cut on its own, not the whole text', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/${'p'.repeat(120)}-${i}.jpg (HTTP 404; watch sample-watch-${i})`)
    const out = redact([...lines, '... and 5 more'].join('\n'))
    expect(out).toContain('sample-watch-19')
    expect(out).toContain('... and 5 more')
  })
  it('leaves watch reference numbers and decimals alone; only a free-standing phone number is replaced', () => {
    const text = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/116500-0001.jpg (watch omega-310-30-42-50-01-001), baseline 18.57; call +91 90000 00000'
    const out = redact(text)
    expect(out).toContain('116500-0001.jpg')
    expect(out).toContain('omega-310-30-42-50-01-001')
    expect(out).toContain('18.57')
    expect(out).not.toMatch(/90000/)
  })
  it('cannot have its time, level or event overwritten by a field', () => {
    const parsed = JSON.parse(formatLogLine('info', 'real', { event: 'fake', level: 'error', time: 'x' }, NOW))
    expect(parsed).toMatchObject({ event: 'real', level: 'info', time: NOW.toISOString() })
  })
})

describe('photo addresses (a photo address that stops answering)', () => {
  it('raises ONE alert for a broken photo link, naming the address and its watch', async () => {
    const check = photoAddressCheck({
      listPhotos: async () => [photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/ok.jpg'), photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/gone.jpg', 'w-2')],
      probe: async (url) => (url.endsWith('gone.jpg') ? { ok: false, status: 404 } : { ok: true, status: 200 }),
    })
    const alerts = await check.run()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'photo-addresses', severity: 'warning' })
    expect(alerts[0]!.detail).toContain('https://cdn.shopify.com/s/files/1/0001/2345/6789/gone.jpg')
    expect(alerts[0]!.detail).toContain('w-2')
    expect(alerts[0]!.detail).not.toContain('ok.jpg')
  })
  it('raises nothing when every address answers', async () => {
    const check = photoAddressCheck({ listPhotos: async () => [photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg')], probe: async () => ({ ok: true, status: 200 }) })
    expect(await check.run()).toEqual([])
  })
  it('still raises one alert for many broken addresses, listing the first ones and the total', async () => {
    const photos = Array.from({ length: 30 }, (_, i) => photo(`https://cdn.shopify.com/s/files/1/0001/2345/6789/${i}.jpg`))
    const alerts = await photoAddressCheck({ listPhotos: async () => photos, probe: async () => ({ ok: false, status: 500 }), listMax: 10 }).run()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.title).toContain('30')
    expect(alerts[0]!.detail).toContain('and 20 more')
  })
  it('counts an address that is not https as broken without fetching it', async () => {
    const probe = vi.fn(async () => ({ ok: true, status: 200 }))
    const alerts = await photoAddressCheck({ listPhotos: async () => [photo('http://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg')], probe }).run()
    expect(alerts).toHaveLength(1)
    expect(probe).not.toHaveBeenCalled()
  })
  it('treats a probe that throws (timeout, refused) as a broken address', async () => {
    const alerts = await photoAddressCheck({
      listPhotos: async () => [photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg')],
      probe: async () => {
        throw new Error('timeout')
      },
    }).run()
    expect(alerts).toHaveLength(1)
  })
  it('checks each address once, even when two watches share it', async () => {
    const probe = vi.fn(async () => ({ ok: true, status: 200 }))
    await photoAddressCheck({ listPhotos: async () => [photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', 'w1'), photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', 'w2')], probe }).run()
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('names 20 broken addresses by default and counts the rest', async () => {
    const photos = Array.from({ length: 25 }, (_, i) => photo(`https://cdn.shopify.com/s/files/1/0001/2345/6789/${i}.jpg`))
    const alerts = await photoAddressCheck({ listPhotos: async () => photos, probe: async () => ({ ok: false, status: 404 }) }).run()
    expect(alerts[0]!.detail.split('\n').filter((l) => l.includes('.jpg'))).toHaveLength(20)
    expect(alerts[0]!.detail).toContain('and 5 more')
  })
  it('counts an address outside cdn.shopify.com (or outside the shop\'s folder) as broken without fetching it', async () => {
    const probe = vi.fn(async () => ({ ok: true, status: 200 }))
    const alerts = await photoAddressCheck({
      listPhotos: async () => [photo('https://10.0.0.5/a.jpg'), photo('https://cdn.shopify.com/s/files/1/0009/9999/9999/other.jpg')],
      probe,
      shopPrefix: '/s/files/1/0001/2345/6789/',
    }).run()
    expect(alerts[0]!.title).toContain('2')
    expect(probe).not.toHaveBeenCalled()
  })
  it('names an address without its query or login part', async () => {
    const alerts = await photoAddressCheck({
      listPhotos: async () => [photo('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg?token=made-up-secret')],
      probe: async () => ({ ok: false, status: 403 }),
    }).run()
    expect(alerts[0]!.detail).toContain('a.jpg')
    expect(alerts[0]!.detail).not.toContain('made-up-secret')
  })
  it('names each watch once', async () => {
    const url = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg'
    const alerts = await photoAddressCheck({ listPhotos: async () => [photo(url, 'w1'), photo(url, 'w1'), photo(url, 'w2')], probe: async () => ({ ok: false, status: 404 }) }).run()
    expect(alerts[0]!.detail).toContain('watch w1, w2)')
  })
  it('asks a few addresses at a time, never more than its limit', async () => {
    let open = 0
    let most = 0
    const probe = async () => {
      open += 1
      most = Math.max(most, open)
      await new Promise((r) => setTimeout(r, 5))
      open -= 1
      return { ok: true, status: 200 }
    }
    const photos = Array.from({ length: 20 }, (_, i) => photo(`https://cdn.shopify.com/s/files/1/0001/2345/6789/${i}.jpg`))
    await photoAddressCheck({ listPhotos: async () => photos, probe, concurrency: 4 }).run()
    expect(most).toBe(4)
  })
  it('stops asking at its time budget and says how many addresses were not checked', async () => {
    let clock = 0
    const probe = vi.fn(async () => {
      clock += 60_000
      return { ok: true, status: 200 }
    })
    const photos = Array.from({ length: 10 }, (_, i) => photo(`https://cdn.shopify.com/s/files/1/0001/2345/6789/${i}.jpg`))
    const alerts = await photoAddressCheck({ listPhotos: async () => photos, probe, concurrency: 1, budgetMs: 120_000, now: () => clock }).run()
    expect(probe).toHaveBeenCalledTimes(2)
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.title).toMatch(/8 photo addresses were not checked/)
  })
})

describe('probePhoto (the real probe, with a stand-in fetch)', () => {
  it('asks with HEAD, follows no redirect, gives up after a time limit, and accepts an image answer', async () => {
    const send = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } }))
    expect(await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', send as unknown as typeof fetch)).toEqual({ ok: true, status: 200 })
    const init = send.mock.calls[0]![1]!
    expect(init.method).toBe('HEAD')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
  it('counts a 404, a redirect and an answer that is not an image as broken', async () => {
    const answer = (status: number, type = 'image/jpeg') => vi.fn(async () => new Response(null, { status, headers: { 'content-type': type } }))
    expect((await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', answer(404) as unknown as typeof fetch)).ok).toBe(false)
    expect((await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', answer(302) as unknown as typeof fetch)).ok).toBe(false)
    expect((await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', answer(200, 'text/html') as unknown as typeof fetch)).ok).toBe(false)
  })
  it('tries GET when the host refuses HEAD', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } }))
    expect(await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.webp', send as unknown as typeof fetch)).toEqual({ ok: true, status: 200 })
    expect(send.mock.calls[1]![1]!.method).toBe('GET')
  })
  it('gives up after PROBE_TIMEOUT_MS, ten seconds', () => {
    expect(PROBE_TIMEOUT_MS).toBe(10_000)
  })
  it('accepts only exactly 200 and an image type, as the photo-link rule does', async () => {
    const answer = (status: number, type: string) => vi.fn(async () => new Response(null, { status, headers: { 'content-type': type } }))
    const url = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg'
    expect((await probePhoto(url, answer(204, 'image/jpeg') as unknown as typeof fetch)).ok).toBe(false)
    expect((await probePhoto(url, answer(200, 'image/') as unknown as typeof fetch)).ok).toBe(false)
    expect((await probePhoto(url, answer(200, 'image/png; charset=binary') as unknown as typeof fetch)).ok).toBe(true)
  })
  it('never fetches an address outside cdn.shopify.com', async () => {
    const send = vi.fn()
    expect(await probePhoto('https://localhost:3000/admin', send as unknown as typeof fetch)).toEqual({ ok: false, status: null })
    expect(send).not.toHaveBeenCalled()
  })
  it('tries GET on 501 as well, and cancels the GET body unread', async () => {
    const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])) } })
    const cancel = vi.spyOn(body, 'cancel')
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 501 }))
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } }))
    expect((await probePhoto('https://cdn.shopify.com/s/files/1/0001/2345/6789/a.jpg', send as unknown as typeof fetch)).ok).toBe(true)
    expect(send.mock.calls[1]![1]!.method).toBe('GET')
    expect(cancel).toHaveBeenCalled()
  })
})

describe('enquiry clicks below the baseline', () => {
  it('raises ONE alert when yesterday\'s clicks are below half the baseline', async () => {
    const countClicks = vi.fn(async () => 4)
    const alerts = await clickDropCheck({ baselinePerDay: 20, countClicks, now: () => NOW }).run()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'enquiry-clicks', severity: 'critical' })
    expect(alerts[0]!.detail).toContain('4')
    expect(alerts[0]!.detail).toContain('20')
    // Yesterday, as a whole day in UTC.
    expect(countClicks).toHaveBeenCalledWith('2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z')
  })
  it('raises nothing at or above the threshold', async () => {
    expect(await clickDropCheck({ baselinePerDay: 20, countClicks: async () => 10, now: () => NOW }).run()).toEqual([])
    expect(await clickDropCheck({ baselinePerDay: 20, countClicks: async () => 25, now: () => NOW }).run()).toEqual([])
  })
  it('rounds the baseline it names, so the alert reads as a number', async () => {
    const alerts = await clickDropCheck({ baselinePerDay: 18.571428571428573, countClicks: async () => 2, now: () => NOW }).run()
    expect(alerts[0]!.detail).toContain('18.57 a day')
    expect(alerts[0]!.detail).not.toContain('18.5714')
    expect(redact(alerts[0]!.detail)).not.toContain('<number>')
  })
  it('takes its threshold as an input', async () => {
    expect(await clickDropCheck({ baselinePerDay: 20, threshold: 0.8, countClicks: async () => 15, now: () => NOW }).run()).toHaveLength(1)
  })
  it('without a baseline (B-3.1 not recorded yet) raises one warning instead of staying silent', async () => {
    const countClicks = vi.fn(async () => 0)
    const alerts = await clickDropCheck({ baselinePerDay: null, countClicks, now: () => NOW }).run()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ severity: 'warning' })
    expect(alerts[0]!.title).toMatch(/baseline/i)
    expect(countClicks).not.toHaveBeenCalled()
  })
  it('reads the baseline from ZI_CLICK_BASELINE_PER_DAY, a positive number, or none', () => {
    expect(readClickBaseline({ ZI_CLICK_BASELINE_PER_DAY: '18.5' })).toBe(18.5)
    expect(readClickBaseline({})).toBeNull()
    expect(() => readClickBaseline({ ZI_CLICK_BASELINE_PER_DAY: 'many' })).toThrow(/ZI_CLICK_BASELINE_PER_DAY/)
    expect(() => readClickBaseline({ ZI_CLICK_BASELINE_PER_DAY: '0' })).toThrow(/ZI_CLICK_BASELINE_PER_DAY/)
  })
})

describe('sendAlert: the one sender', () => {
  // Made-up values: the email service (B-2.4) counts as set up when it has a key and a sender address.
  const EMAIL_SERVICE = { RESEND_API_KEY: 're_made_up_test_key', ZI_EMAIL_FROM_ADDRESS: 'site@example.com' }
  const alert: Alert = { check: 'photo-addresses', severity: 'warning', title: '1 photo address stopped answering', detail: 'https://cdn.shopify.com/s/files/1/0001/2345/6789/gone.jpg (watch w-2)' }

  it('is off by default: the alert is only logged', () => {
    expect(readAlertChannel({})).toEqual({ channel: 'log' })
    expect(readAlertChannel({ ZI_ALERTS: 'yes' })).toEqual({ channel: 'log' })
  })
  it('switched to email, needs the recipient address', () => {
    expect(readAlertChannel({ ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'alerts@example.com', ...EMAIL_SERVICE })).toEqual({ channel: 'email', to: 'alerts@example.com' })
    expect(() => readAlertChannel({ ZI_ALERTS: 'email', ...EMAIL_SERVICE })).toThrow(/ZI_ALERT_EMAIL_TO/)
    expect(() => readAlertChannel({ ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'not an address', ...EMAIL_SERVICE })).toThrow(/ZI_ALERT_EMAIL_TO/)
  })
  it('always writes the structured log line, then notifies once', async () => {
    const lines: string[] = []
    const notify = vi.fn(async () => {})
    await sendAlert(alert, { name: 'test', notify }, (line) => lines.push(line))
    expect(notify).toHaveBeenCalledWith(alert)
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'monitoring_alert', check: 'photo-addresses', severity: 'warning' })
  })
  it('never throws when the channel fails, and logs the failure', async () => {
    const lines: string[] = []
    await expect(
      sendAlert(alert, { name: 'email', notify: async () => { throw new Error('down for owner@example.com') } }, (line) => lines.push(line)),
    ).resolves.toBeUndefined()
    expect(lines.some((l) => JSON.parse(l).event === 'monitoring_alert_not_sent')).toBe(true)
    expect(lines.join('\n')).not.toContain('owner@example.com')
  })
  it('the email channel sends through the email service (B-2.4) with the alert as the subject', async () => {
    const sendEmail = vi.fn(async (_m: unknown) => ({ id: 'made-up-id' }))
    await emailNotifier({ sendEmail } as never, 'alerts@example.com').notify(alert)
    expect(sendEmail).toHaveBeenCalledWith({
      to: 'alerts@example.com',
      subject: `[Zeus Independent alert] ${alert.title}`,
      text: expect.stringContaining(alert.detail),
    })
  })
  it('switched to email, needs the email service (B-2.4) set up too, naming the setting and never a value', () => {
    expect(() => readAlertChannel({ ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'alerts@example.com' })).toThrow(/RESEND_API_KEY/)
  })
  it('the log line carries the detail, cleaned of contact details', async () => {
    const lines: string[] = []
    await sendAlert({ ...alert, detail: 'https://cdn.shopify.com/s/files/1/0001/2345/6789/gone.jpg; call +91 90000 00000' }, logNotifier, (l) => lines.push(l))
    const parsed = JSON.parse(lines[0]!)
    expect(parsed.detail).toContain('gone.jpg')
    expect(parsed.detail).not.toMatch(/90000/)
  })
  it('an email the service did not confirm (an empty id, or the console stand-in) counts as not sent', async () => {
    for (const answer of [{ id: '' }, undefined]) {
      const lines: string[] = []
      const notifier = emailNotifier({ sendEmail: async () => answer } as never, 'alerts@example.com')
      await sendAlert(alert, notifier, (l) => lines.push(l))
      expect(lines.map((l) => JSON.parse(l).event)).toEqual(['monitoring_alert', 'monitoring_alert_not_sent'])
    }
  })
  it('the email is one line of subject, at most 150 characters, and its text is cleaned of contact details', async () => {
    const sendEmail = vi.fn(async (_m: { subject: string; text: string }) => ({ id: 'made-up-id' }))
    const long: Alert = { check: 'x', severity: 'critical', title: `a\r\nBcc: other@example.com ${'y'.repeat(300)}`, detail: 'write to buyer@example.com' }
    await emailNotifier({ sendEmail } as never, 'alerts@example.com').notify(long)
    const message = sendEmail.mock.calls[0]![0]
    expect(message.subject).not.toMatch(/[\r\n]/)
    expect(message.subject.length).toBeLessThanOrEqual(150)
    expect(message.subject).not.toContain('other@example.com')
    expect(message.text).not.toContain('buyer@example.com')
  })
  it('selectNotifier picks the email channel only when the settings name it', () => {
    const payload = { sendEmail: async () => ({ id: 'made-up-id' }) } as never
    expect(selectNotifier({ channel: 'log' }, payload)).toBe(logNotifier)
    expect(selectNotifier({ channel: 'email', to: 'alerts@example.com' }, payload).name).toBe('email')
  })
  it('alertSender(env, payload) is the sender the daily run gets: email when switched on, the log otherwise', async () => {
    const sendEmail = vi.fn(async () => ({ id: 'made-up-id' }))
    const lines: string[] = []
    await alertSender({ ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'alerts@example.com', ...EMAIL_SERVICE }, { sendEmail } as never, (l) => lines.push(l))(alert)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(JSON.parse(lines[0]!).channel).toBe('email')
    const off = vi.fn(async () => ({ id: 'made-up-id' }))
    await alertSender({}, { sendEmail: off } as never, () => {})(alert)
    expect(off).not.toHaveBeenCalled()
  })
  it('alertSender with a bad alert setting still sends to the log, plus one critical alert about the setting', async () => {
    const lines: string[] = []
    const send = alertSender({ ZI_ALERTS: 'email' }, { sendEmail: async () => ({ id: 'x' }) } as never, (l) => lines.push(l))
    await send(alert)
    await send(alert)
    const events = lines.map((l) => JSON.parse(l))
    expect(events.filter((e) => e.event === 'monitoring_settings_invalid')).toHaveLength(1)
    expect(events.filter((e) => e.check === 'monitoring-settings')).toHaveLength(1)
    expect(events.filter((e) => e.event === 'monitoring_alert' && e.check === 'photo-addresses')).toHaveLength(2)
    expect(events.every((e) => e.channel === undefined || e.channel === 'log')).toBe(true)
  })
  it('a bad alert setting is logged as soon as the sender is made, even when no alert follows', () => {
    const lines: string[] = []
    alertSender({ ZI_ALERTS: 'email', ZI_ALERT_EMAIL_TO: 'not an address' }, { sendEmail: async () => ({ id: 'x' }) } as never, (l) => lines.push(l))
    expect(lines.map((l) => JSON.parse(l))).toEqual([expect.objectContaining({ level: 'error', event: 'monitoring_settings_invalid', reason: expect.stringMatching(/ZI_ALERT_EMAIL_TO/) })])
  })
  it('the email keeps every named address of a long photo alert', async () => {
    const sendEmail = vi.fn(async (_m: { text: string }) => ({ id: 'made-up-id' }))
    const lines = Array.from({ length: 20 }, (_, i) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/${'p'.repeat(120)}-${i}.jpg (HTTP 404; watch w-${i})`)
    await emailNotifier({ sendEmail } as never, 'alerts@example.com').notify({ ...alert, detail: [...lines, '... and 5 more'].join('\n') })
    expect(sendEmail.mock.calls[0]![0].text).toContain('w-19')
    expect(sendEmail.mock.calls[0]![0].text).toContain('... and 5 more')
  })
  it('the log channel sends nothing', async () => {
    await expect(logNotifier.notify(alert)).resolves.toBeUndefined()
  })
})

describe('runChecks: the daily run', () => {
  it('runs every check and sends each alert once', async () => {
    const a: Alert = { check: 'a', severity: 'warning', title: 'A', detail: 'a' }
    const checks: Check[] = [
      { name: 'a', run: async () => [a] },
      { name: 'b', run: async () => [] },
    ]
    const sent: Alert[] = []
    const summary = await runChecks(checks, async (alert) => void sent.push(alert), () => {})
    expect(sent).toEqual([a])
    expect(summary).toEqual({ checks: 2, alerts: 1, failedChecks: 0 })
  })
  it('turns a check that throws into an alert, and still runs the others', async () => {
    const sent: Alert[] = []
    const checks: Check[] = [
      { name: 'broken', run: async () => { throw new Error('database down') } },
      { name: 'b', run: async () => [{ check: 'b', severity: 'warning', title: 'B', detail: 'b' }] },
    ]
    const summary = await runChecks(checks, async (alert) => void sent.push(alert), () => {})
    expect(sent.map((x) => x.check)).toEqual(['broken', 'b'])
    expect(sent[0]).toMatchObject({ severity: 'critical' })
    expect(summary.failedChecks).toBe(1)
  })
  it('logs one summary line', async () => {
    const lines: string[] = []
    await runChecks([], async () => {}, (line) => lines.push(line))
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ event: 'monitoring_run', checks: 0, alerts: 0 })
  })
  it('a check that throws: the alert names the error kind only; the reason goes to the log, cut short and cleaned', async () => {
    const sent: Alert[] = []
    const lines: string[] = []
    const failing: Check = { name: 'clicks', run: async () => { throw new Error(`getaddrinfo ENOTFOUND db.private.test for buyer@example.com ${'z'.repeat(2000)}`) } }
    await runChecks([failing], async (a) => void sent.push(a), (l) => lines.push(l))
    expect(sent[0]!.detail).not.toContain('db.private.test')
    expect(sent[0]!.detail).toContain('Error')
    const failed = lines.map((l) => JSON.parse(l)).find((e) => e.event === 'monitoring_check_failed')
    expect(failed).toMatchObject({ level: 'error', check: 'clicks' })
    expect(failed.reason.length).toBeLessThanOrEqual(500)
    expect(failed.reason).not.toContain('buyer@example.com')
  })
  it('the summary line is an error when a check could not run', async () => {
    const lines: string[] = []
    await runChecks([{ name: 'x', run: async () => { throw new Error('no') } }], async () => {}, (l) => lines.push(l))
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ event: 'monitoring_run', level: 'error', failedChecks: 1 })
  })
  it(`sends at most MAX_ALERTS_PER_RUN alerts and folds the rest into one`, async () => {
    const many: Alert[] = Array.from({ length: 25 }, (_, i) => ({ check: 'many', severity: i === 20 ? 'critical' : 'warning', title: `T${i}`, detail: 'd' }))
    const sent: Alert[] = []
    const summary = await runChecks([{ name: 'many', run: async () => many }], async (a) => void sent.push(a), () => {})
    expect(MAX_ALERTS_PER_RUN).toBe(10)
    expect(sent).toHaveLength(11)
    expect(sent.at(-1)).toMatchObject({ check: 'monitoring', title: '15 more alerts were found in this run' })
    expect(sent.at(-1)!.detail).toContain('T10')
    expect(sent.at(-1)!.severity).toBe('critical')
    expect(sent.slice(0, 10).every((a) => a.severity === 'warning')).toBe(true)
    expect(summary.alerts).toBe(25)
  })
})

describe('checks.ts: the list the daily run calls (contract C7)', () => {
  it('lists the photo-address check, the click check and the three importer checks (B-5.7), by name', () => {
    const checks = createChecks({
      listPhotos: async () => [],
      probe: async () => ({ ok: true, status: 200 }),
      countClicks: async () => 0,
      baselinePerDay: 10,
    })
    // The importer check names are Person A's (A-5.7); they are pinned in monitoring-importer-checks.test.ts only.
    expect(checks.map((c) => c.name)).toEqual(['photo-addresses', 'enquiry-clicks', ...importerChecks.map((c) => c.name)])
    for (const c of checks) expect(typeof c.run).toBe('function')
  })
})
