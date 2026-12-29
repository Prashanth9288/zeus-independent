// B-2.9: GET /api/health answers whether the app is up and runs a supported Node version. It is public (the request
// guard lets it through in every mode, so a host's uptime check needs no password), so it says only "ok" or not:
// no version number, no setting, nothing read from the environment, and it never touches the database.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MIN_NODE, healthResponse, nodeIsSupported } from '@/app/api/health/health'
import * as route from '@/app/api/health/route'
import { guardRequest } from '@/server/security/page-guard'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the Node version check', () => {
  it('is Node 22.24.0, the version the owner chose on 28 Dec 2026 (AP-5)', () => {
    expect(MIN_NODE).toBe('22.24.0')
  })

  it('accepts the minimum and any later 22.x', () => {
    for (const v of ['22.24.0', '22.24.1', '22.25.0', '22.30.1', 'v22.24.0']) expect(nodeIsSupported(v), v).toBe(true)
  })

  it('refuses an older 22.x, another major version and anything that is not a version', () => {
    for (const v of ['22.23.5', '22.23.9', '22.23.4', '22.22.9', '20.19.0', '20.30.0', '24.22.3', '24.30.0', '26.13.1', '26.23.5', '23.0.0', '', 'abc', '22', '22.23', '22.x.1']) {
      expect(nodeIsSupported(v), v).toBe(false)
    }
  })

  it('compares against another minimum when given one (AP-5 raises it to 22.24.0)', () => {
    expect(nodeIsSupported('22.23.5', '22.24.0')).toBe(false)
    expect(nodeIsSupported('22.24.0', '22.24.0')).toBe(true)
  })
})

describe('GET /api/health', () => {
  it('answers 200 ok on a supported Node, never cached', async () => {
    const res = healthResponse('22.24.0')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(await res.json()).toEqual({ status: 'ok', node: 'ok' })
  })

  it('answers 503 on an unsupported Node and names the version only in the host log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = healthResponse('26.13.1')
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ status: 'wrong-node', node: 'unsupported' })
    expect(text).not.toContain('26.13.1')
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0][0])).toContain('26.13.1')
  })

  it('with no version given, checks the Node it runs on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const live = healthResponse()
    const expected = healthResponse(process.versions.node)
    expect(live.status).toBe(expected.status)
    expect(await live.json()).toEqual(await expected.json())
  })

  it('the route passes no version of its own, so it reports the Node it runs on, and prints no version', async () => {
    vi.resetModules()
    const spy = vi.fn((_version?: string) => new Response('{}'))
    vi.doMock('@/app/api/health/health', () => ({ healthResponse: spy }))
    const fresh = await import('@/app/api/health/route')
    fresh.GET()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([])
    vi.doUnmock('@/app/api/health/health')
    vi.resetModules()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await route.GET().text()).not.toContain(process.versions.node)
  })

  // Next.js itself answers HEAD (from GET) and OPTIONS, and 405 for every other method.
  it('is worked out on every request, never at build time, and exports only GET', () => {
    expect(route.dynamic).toBe('force-dynamic')
    expect(Object.keys(route).sort()).toEqual(['GET', 'dynamic'])
  })
})

describe('the request guard lets the health check through', () => {
  const at = (env: Record<string, string>, rawQuery = '') =>
    guardRequest({ pathname: '/api/health', rawQuery, authorization: null, clientAddress: 'x' }, env, Date.now())

  it('on staging without the password, in production without a signature, and on this computer', () => {
    expect(at({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: 'made-up-password' })).toEqual({ pass: true })
    expect(at({ NODE_ENV: 'production' })).toEqual({ pass: true })
    expect(at({ NODE_ENV: 'development', ZI_PAGE_GUARD: 'off' })).toEqual({ pass: true })
  })

  it('while a page next to it still needs the staging password', () => {
    const env = { NODE_ENV: 'production', ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: 'made-up-password' }
    expect(guardRequest({ pathname: '/', rawQuery: '', authorization: null, clientAddress: 'x' }, env, Date.now())).toMatchObject({
      pass: false,
      status: 401,
    })
  })
})
