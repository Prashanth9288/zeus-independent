// B-3.3: GET /api/cron/fx, the address the host's scheduler calls once a day to fetch the exchange rates. It accepts
// only the standing credential the owner enters for this one job in the host's settings (CRON_SECRET; Vercel's
// scheduler sends it as "Authorization: Bearer <secret>"), answers 403 to anyone else (guide section 8.2), and calls
// runFxFetch() from Person A's src/server/fx (contract C15). The reply never carries a rate, a setting or an error text.
import { inspect } from 'node:util'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Rate } from '@/domain/currency'
import { guardRequest } from '@/server/security/page-guard'

const runFxFetch = vi.fn<() => Promise<Rate[]>>()
vi.mock('@/server/fx', () => ({ runFxFetch: () => runFxFetch() }))

const { GET, dynamic } = await import('@/app/api/cron/fx/route')
const routeModule = await import('@/app/api/cron/fx/route')

const SECRET = 'made-up-cron-secret-0123456789abcdef'
const URL_ = 'https://staging.example.test/api/cron/fx'
const call = (authorization?: string) => GET(new Request(URL_, { headers: authorization === undefined ? {} : { authorization } }))
const rate = (currency: string, stale = false): Rate => ({ currency, perUsd: 1, date: '2026-12-27', stale })

let logged: unknown[][]
/** Everything logged, as the console would print it: an Error's own text is in it, which JSON.stringify leaves out. */
const logText = () => logged.map((args) => args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' ')).join('\n')
beforeEach(() => {
  runFxFetch.mockReset()
  runFxFetch.mockResolvedValue([rate('USD'), rate('INR'), rate('EUR')])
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

describe('who may call it', () => {
  it('runs the job for the scheduler with the right credential', async () => {
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(runFxFetch).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ status: 'ok', currencies: 3, stale: 0 })
  })

  it('answers 403 and runs nothing without the header, with a wrong one or with another scheme', async () => {
    for (const header of [undefined, '', 'Bearer', 'Bearer ', 'Bearer wrong', `Bearer ${SECRET}x`, `Bearer  ${SECRET}`, `bearer ${SECRET}`, SECRET, `Basic ${SECRET}`, `users API-Key ${SECRET}`]) {
      const res = await call(header)
      expect(res.status, String(header)).toBe(403)
      expect(await res.json()).toEqual({ status: 'refused' })
    }
    expect(runFxFetch).not.toHaveBeenCalled()
  })

  it('refuses everyone while no credential is set, even a caller sending an empty or "undefined" one', async () => {
    for (const value of ['', '   ']) {
      vi.stubEnv('CRON_SECRET', value)
      for (const header of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${value}`]) expect((await call(header)).status).toBe(403)
    }
    vi.stubEnv('CRON_SECRET', undefined as unknown as string)
    expect((await call('Bearer undefined')).status).toBe(403)
    expect(runFxFetch).not.toHaveBeenCalled()
  })

  it('refuses a credential of 15 characters and accepts one of 16', async () => {
    for (const [length, status] of [[15, 403], [16, 200]] as const) {
      const secret = 'a1'.repeat(8).slice(0, length)
      vi.stubEnv('CRON_SECRET', secret)
      expect((await call(`Bearer ${secret}`)).status, `${length} characters`).toBe(status)
    }
    expect(runFxFetch).toHaveBeenCalledTimes(1)
  })

  it('says once in the log that the credential is missing, so strangers calling again and again cannot fill it', async () => {
    vi.resetModules()
    const fresh = await import('@/app/api/cron/fx/route')
    vi.stubEnv('CRON_SECRET', '')
    for (let i = 0; i < 5; i += 1) expect((await fresh.GET(new Request(URL_))).status).toBe(403)
    expect(logged).toHaveLength(1)
    expect(logText()).toContain('CRON_SECRET is not set')
  })

  it('refuses a credential shorter than 16 characters, so a weak one never works', async () => {
    vi.stubEnv('CRON_SECRET', 'short-secret')
    expect((await call('Bearer short-secret')).status).toBe(403)
    expect(runFxFetch).not.toHaveBeenCalled()
  })

  it('never writes the credential in the reply or the log', async () => {
    vi.resetModules()
    const fresh = await import('@/app/api/cron/fx/route')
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
  it('502 when a rate came back stale (the source was down; the last dated rates are kept)', async () => {
    runFxFetch.mockResolvedValue([rate('USD'), rate('INR', true), rate('EUR')])
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ status: 'stale', currencies: 3, stale: 1 })
  })

  it('502 when only the US dollar came back: the source was down and no rate was ever stored', async () => {
    runFxFetch.mockResolvedValue([rate('USD')])
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ status: 'no-rates', currencies: 1, stale: 0 })
    expect(logText()).toContain('no exchange rate')
  })

  it('503 while no rate source is approved (AP-21), as runFxFetch says', async () => {
    // The real job's own error, so a change of its wording fails here instead of turning into a 500 in production.
    const real = await vi.importActual<typeof import('@/server/fx')>('@/server/fx')
    runFxFetch.mockImplementation(() => real.runFxFetch({ source: null }))
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ status: 'no-source' })
  })

  it('500 on any other failure, with no error text in the reply or the log', async () => {
    // Built from parts, so the secret scan does not take this made-up address for a real one.
    const address = ['postgres://', 'made', ':', 'up', '@', 'db.example.test:5432/zi'].join('')
    const error = Object.assign(new Error(`connect failed to ${address}`), { code: 'ECONNREFUSED' })
    runFxFetch.mockRejectedValue(error)
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ status: 'failed' })
    expect(text).not.toContain('postgres')
    expect(logText()).not.toContain('postgres')
    expect(logText()).not.toContain('db.example.test')
    expect(logText()).toContain('ECONNREFUSED')
  })

  it('is never cached, and never carries a rate', async () => {
    for (const header of [`Bearer ${SECRET}`, 'Bearer wrong']) {
      const res = await call(header)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.text()).not.toContain('perUsd')
    }
  })

  it('is worked out on every request and exports only GET (the scheduler calls GET)', () => {
    expect(dynamic).toBe('force-dynamic')
    expect(Object.keys(routeModule).sort()).toEqual(['GET', 'dynamic'])
  })
})

describe('the request guard', () => {
  it('leaves the route to its own check in production, and refuses it through the App Proxy', () => {
    const at = (rawQuery: string) =>
      guardRequest({ pathname: '/api/cron/fx', rawQuery, authorization: null, clientAddress: 'x' }, { NODE_ENV: 'production' }, Date.now())
    expect(at('')).toEqual({ pass: true })
    expect(at('path_prefix=%2Fapps%2Fzi')).toMatchObject({ pass: false, status: 403 })
  })
})
