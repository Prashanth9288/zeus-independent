// B-3.4 (guide finding 36): GET /api/cron/monitoring, the address the host's scheduler calls once a day to start the
// daily checks (broken photo addresses, a drop in enquiry clicks, the importer checks). It accepts only the standing
// credential the owner enters for it in the host's settings (CRON_SECRET; Vercel's scheduler sends it as
// "Authorization: Bearer <secret>"), answers 403 to anyone else and then opens no database and runs nothing. The reply
// carries counts only: never an alert, a setting or an error text. Its schedule stays held (AP-28); this is the address.
import { inspect } from 'node:util'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Summary = { checks: number; alerts: number; failedChecks: number }
const runDailyMonitoring = vi.fn<(env: unknown, deps: { payload: unknown }) => Promise<Summary>>()
const getPayload = vi.fn<(options: unknown) => Promise<unknown>>()
const DATABASE = { name: 'the stand-in database' }

vi.mock('payload', () => ({ getPayload: (options: unknown) => getPayload(options) }))
vi.mock('@payload-config', () => ({ default: { name: 'the stand-in config' } }))
vi.mock('@/server/monitoring/daily', () => ({ runDailyMonitoring: (env: unknown, deps: { payload: unknown }) => runDailyMonitoring(env, deps) }))

const routeModule = await import('@/app/api/cron/monitoring/route')
const { GET } = routeModule

const SECRET = 'made-up-cron-secret-0123456789abcdef'
const URL_ = 'https://staging.example.test/api/cron/monitoring'
const call = (authorization?: string) => GET(new Request(URL_, { headers: authorization === undefined ? {} : { authorization } }))

let logged: unknown[][]
/** Everything logged, as the console would print it: an Error's own text is in it, which JSON.stringify leaves out. */
const logText = () => logged.map((args) => args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' ')).join('\n')
beforeEach(() => {
  runDailyMonitoring.mockReset()
  runDailyMonitoring.mockResolvedValue({ checks: 5, alerts: 0, failedChecks: 0 })
  getPayload.mockReset()
  getPayload.mockResolvedValue(DATABASE)
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args))
  }
  vi.stubEnv('CRON_SECRET', SECRET)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the address', () => {
  it('is a GET that is never cached, and nothing else answers', () => {
    expect(routeModule.dynamic).toBe('force-dynamic')
    expect(Object.keys(routeModule).sort()).toEqual(['GET', 'dynamic'])
  })
})

describe('who may call it', () => {
  it('runs the daily checks for the scheduler with the right credential, on the real settings and the database', async () => {
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', checks: 5, alerts: 0, failedChecks: 0 })
    expect(runDailyMonitoring).toHaveBeenCalledTimes(1)
    expect(runDailyMonitoring.mock.calls[0][0]).toBe(process.env)
    expect(runDailyMonitoring.mock.calls[0][1].payload).toBe(DATABASE)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('answers 403 and runs nothing, and opens no database, without the header, with a wrong one or with another scheme', async () => {
    for (const header of [undefined, '', 'Bearer', 'Bearer ', 'Bearer wrong', `Bearer ${SECRET}x`, `Bearer  ${SECRET}`, `bearer ${SECRET}`, SECRET, `Basic ${SECRET}`, `users API-Key ${SECRET}`]) {
      const res = await call(header)
      expect(res.status, String(header)).toBe(403)
      expect(await res.json()).toEqual({ status: 'refused' })
    }
    expect(runDailyMonitoring).not.toHaveBeenCalled()
    expect(getPayload).not.toHaveBeenCalled()
  })

  it('refuses everyone while no credential is set, even a caller sending an empty or "undefined" one', async () => {
    for (const value of ['', '   ']) {
      vi.stubEnv('CRON_SECRET', value)
      for (const header of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${value}`]) expect((await call(header)).status).toBe(403)
    }
    vi.stubEnv('CRON_SECRET', undefined as unknown as string)
    expect((await call('Bearer undefined')).status).toBe(403)
    expect(runDailyMonitoring).not.toHaveBeenCalled()
    expect(getPayload).not.toHaveBeenCalled()
  })

  it('refuses a credential of 15 characters and accepts one of 16', async () => {
    for (const [length, status] of [[15, 403], [16, 200]] as const) {
      const secret = 'a1'.repeat(8).slice(0, length)
      vi.stubEnv('CRON_SECRET', secret)
      expect((await call(`Bearer ${secret}`)).status, `${length} characters`).toBe(status)
    }
    expect(runDailyMonitoring).toHaveBeenCalledTimes(1)
  })

  it('says once in the log that the credential is missing, so strangers calling again and again cannot fill it', async () => {
    vi.resetModules()
    const fresh = await import('@/app/api/cron/monitoring/route')
    vi.stubEnv('CRON_SECRET', '')
    for (let i = 0; i < 5; i += 1) expect((await fresh.GET(new Request(URL_))).status).toBe(403)
    expect(logged).toHaveLength(1)
    expect(logText()).toContain('CRON_SECRET is not set')
    expect(logText()).toContain('[cron monitoring]')
  })

  it('never writes the credential in the reply or the log', async () => {
    vi.resetModules()
    const fresh = await import('@/app/api/cron/monitoring/route')
    const send = async (authorization: string) => {
      const res = await fresh.GET(new Request(URL_, { headers: { authorization } }))
      return `${JSON.stringify([...res.headers])} ${await res.text()}`
    }
    const replies = [await send('Bearer wrong'), await send(`Bearer ${SECRET}`)]
    vi.stubEnv('CRON_SECRET', 'short-secret')
    replies.push(await send('Bearer short-secret'))
    expect(logText()).toContain('CRON_SECRET')
    for (const text of [logText(), ...replies]) {
      expect(text).not.toContain(SECRET)
      expect(text).not.toContain('short-secret')
    }
  })
})

describe('what it answers', () => {
  it('200 with the counts when alerts were found and sent: the run itself went well', async () => {
    runDailyMonitoring.mockResolvedValue({ checks: 5, alerts: 2, failedChecks: 0 })
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', checks: 5, alerts: 2, failedChecks: 0 })
  })

  it('502 when a check could not run, so the host shows a cron run that was not a good day', async () => {
    runDailyMonitoring.mockResolvedValue({ checks: 5, alerts: 1, failedChecks: 1 })
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ status: 'checks-failed', checks: 5, alerts: 1, failedChecks: 1 })
  })

  it('500 on any other failure, with no error text in the reply or the log', async () => {
    // Built from parts, so the secret scan does not take this made-up address for a real one.
    const address = ['postgres://', 'made', ':', 'up', '@', 'db.example.test:5432/zi'].join('')
    runDailyMonitoring.mockRejectedValue(Object.assign(new Error(`connect failed to ${address}`), { code: 'ECONNREFUSED' }))
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ status: 'failed' })
    expect(logText()).toContain('ECONNREFUSED')
    expect(logText()).not.toContain('made:up')
    expect(logText()).not.toContain(address)
  })

  it('500 when the database cannot be opened, and says only the error code', async () => {
    getPayload.mockRejectedValue(Object.assign(new Error('boom with made-up details'), { code: 'ECONNREFUSED' }))
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ status: 'failed' })
    expect(runDailyMonitoring).not.toHaveBeenCalled()
    expect(logText()).not.toContain('made-up details')
  })
})
