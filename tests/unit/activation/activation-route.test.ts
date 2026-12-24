// A-1.13: the activation endpoint (src/app/api/activation/route.ts). Owner only: an editor and a sales user get 403, and
// nobody signed in gets 401. The Activate brand button (A-1.14) calls it, first to preview and then to confirm.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { handleActivation } from '@/server/activation/handle-activation'
import type { ActingUser, ActivationPayload, BrandDoc, WatchDoc } from '@/server/activation/activate-brand'

type Role = 'owner' | 'editor' | 'sales' | 'system'
const user = (role: Role | null): ActingUser => ({ id: 2, email: 'who@example.test', role })

const watch = (id: number, extra: Partial<WatchDoc> = {}): WatchDoc => ({
  id,
  title: `Sample ${id}`,
  reference: `REF-${id}`,
  sourceUrl: 'https://example.com/source',
  holdReasons: [],
  status: 'draft',
  shopifyVisibility: 'live',
  ...extra,
})

function setup(
  options: { user?: ActingUser | null; brand?: BrandDoc | null; watches?: WatchDoc[]; failOn?: unknown; failIn?: 'brands' | 'watches' } = {},
) {
  const brand = options.brand === undefined ? ({ id: 10, handle: 'sample-atelier', status: 'draft', excluded: false } as BrandDoc) : options.brand
  const watches = options.watches ?? [watch(1), watch(2), watch(3, { sourceUrl: null })]
  const findByID = vi.fn(async () => brand)
  const find = vi.fn(async () => ({ docs: watches, hasNextPage: false }))
  const update = vi.fn(async (args: { collection: string }) => {
    if (options.failOn !== undefined && (options.failIn === undefined || options.failIn === args.collection)) throw options.failOn
    return {}
  })
  const authenticate = vi.fn(async (_headers: Headers) => (options.user === undefined ? null : options.user))
  const payload = { findByID, find, update } as unknown as ActivationPayload
  return { deps: { authenticate, payload }, authenticate, findByID, find, update }
}

const post = (body: unknown, init: { contentType?: string | null; raw?: string } = {}) => {
  const headers = new Headers()
  if (init.contentType !== null) headers.set('content-type', init.contentType ?? 'application/json')
  return new Request('http://localhost/api/activation', { method: 'POST', headers, body: init.raw ?? JSON.stringify(body) })
}
const read = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> })

describe('the caller is checked first, and only the owner passes', () => {
  it('answers 401 when nobody is signed in, whatever the body says, and touches nothing', async () => {
    const { deps, findByID, update } = setup({ user: null })
    const { status } = await read(await handleActivation(post(null, { raw: '{{{' }), deps))
    expect(status).toBe(401)
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it.each<Role>(['editor', 'sales', 'system'])('answers 403 for the %s role, for a preview and for a confirm', async (role) => {
    for (const mode of ['preview', 'confirm']) {
      const { deps, findByID, find, update } = setup({ user: user(role) })
      const { status, body } = await read(await handleActivation(post({ brandId: 10, mode }), deps))
      expect(status, `${role} ${mode}`).toBe(403)
      expect(typeof body.error).toBe('string')
      expect(findByID).not.toHaveBeenCalled()
      expect(find).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    }
  })

  it('answers 403 for a signed-in user with no role', async () => {
    const { deps, update } = setup({ user: { id: 2, role: null } })
    expect((await handleActivation(post({ brandId: 10, mode: 'confirm' }), deps)).status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })

  it('hands the request headers (with the login cookie) to the sign-in check', async () => {
    const { deps, authenticate } = setup({ user: null })
    const request = post({ brandId: 10, mode: 'preview' })
    await handleActivation(request, deps)
    expect(authenticate).toHaveBeenCalledExactlyOnceWith(request.headers)
  })
})

describe('a preview', () => {
  it('answers with the counts and the reasons, and writes nothing', async () => {
    const { deps, update } = setup({ user: user('owner') })
    const { status, body } = await read(await handleActivation(post({ brandId: 10, mode: 'preview' }), deps))
    expect(status).toBe(200)
    expect(body).toEqual({
      ok: true,
      mode: 'preview',
      brand: { id: 10, handle: 'sample-atelier', status: 'draft' },
      counts: { activate: 2, stayDraft: 1, alreadyActive: 0, archived: 0 },
      reasons: { 'no source link': 1 },
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('passes the owner\'s box about records not live on Shopify on', async () => {
    const watches = [watch(1, { shopifyVisibility: 'hidden' }), watch(2)]
    const off = await read(await handleActivation(post({ brandId: 10, mode: 'preview', includeNotLive: false }), setup({ user: user('owner'), watches }).deps))
    const on = await read(await handleActivation(post({ brandId: 10, mode: 'preview', includeNotLive: true }), setup({ user: user('owner'), watches }).deps))
    expect((off.body.counts as { activate: number }).activate).toBe(1)
    expect((on.body.counts as { activate: number }).activate).toBe(2)
  })

  it('does not list the watches themselves: only counts and reasons leave the server', async () => {
    const { deps } = setup({ user: user('owner'), watches: [watch(1, { title: 'Secret model name' })] })
    const text = await (await handleActivation(post({ brandId: 10, mode: 'preview' }), deps)).text()
    expect(text).not.toContain('Secret model name')
    expect(text).not.toContain('example.com')
  })
})

describe('a confirm', () => {
  it('activates and answers with how many, as the owner', async () => {
    const { deps, update } = setup({ user: user('owner') })
    const { status, body } = await read(await handleActivation(post({ brandId: 10, mode: 'confirm' }), deps))
    expect(status).toBe(200)
    expect(body).toEqual({
      ok: true,
      mode: 'confirm',
      brandActivated: true,
      activated: 2,
      refused: [],
      counts: { activate: 2, stayDraft: 1, alreadyActive: 0, archived: 0 },
      reasons: { 'no source link': 1 },
    })
    expect(update).toHaveBeenCalledTimes(3) // the brand, then two watches
  })

  it('answers 422 with the rule\'s own words when a save rule refuses the brand, and no watch is touched', async () => {
    const rule = Object.assign(new Error('The brand needs a description first.'), { status: 400 })
    const { deps, update } = setup({ user: user('owner'), failOn: rule, failIn: 'brands' })
    const { status, body } = await read(await handleActivation(post({ brandId: 10, mode: 'confirm' }), deps))
    expect(status).toBe(422)
    expect(body).toMatchObject({ error: 'The brand needs a description first.' })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('reports each watch a save rule refused, with the rule\'s words, and answers 200 for the rest', async () => {
    const rule = Object.assign(new Error('Needs an estimate.'), { status: 400 })
    const { deps } = setup({ user: user('owner'), failOn: rule, failIn: 'watches' })
    const { status, body } = await read(await handleActivation(post({ brandId: 10, mode: 'confirm' }), deps))
    expect(status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      brandActivated: true,
      activated: 0,
      refused: [
        { id: 1, message: 'Needs an estimate.' },
        { id: 2, message: 'Needs an estimate.' },
      ],
    })
  })

  it('answers 500, with how far it got and without the reason, when a fault stops the run', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { deps } = setup({ user: user('owner'), failOn: new Error('connection to db.internal:5432 refused password=hunter2') })
    const response = await handleActivation(post({ brandId: 10, mode: 'confirm' }), deps)
    const text = await response.text()
    expect(response.status).toBe(500)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('db.internal')
    expect(JSON.parse(text)).toMatchObject({ activated: 0, remaining: 2 })
  })
})

describe('refusals about the brand', () => {
  it('404 for a brand that does not exist', async () => {
    const { deps, update } = setup({ user: user('owner'), brand: null })
    expect((await handleActivation(post({ brandId: 99, mode: 'confirm' }), deps)).status).toBe(404)
    expect(update).not.toHaveBeenCalled()
  })

  it.each([
    ['excluded', { id: 10, handle: 'graham' }],
    ['flagged as excluded', { id: 10, handle: 'x', excluded: true }],
    ['archived', { id: 10, handle: 'x', status: 'archived' }],
  ])('409 for a brand that is %s, for a preview and for a confirm, and nothing is written', async (_name, brand) => {
    for (const mode of ['preview', 'confirm']) {
      const { deps, update } = setup({ user: user('owner'), brand: brand as BrandDoc })
      const { status, body } = await read(await handleActivation(post({ brandId: 10, mode }), deps))
      expect(status).toBe(409)
      expect(typeof body.error).toBe('string')
      expect(update).not.toHaveBeenCalled()
    }
  })
})

describe('a request that is not well formed', () => {
  it('answers 415 when the body is not sent as JSON', async () => {
    const { deps, update } = setup({ user: user('owner') })
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', null]) {
      expect((await handleActivation(post({ brandId: 10, mode: 'confirm' }, { contentType }), deps)).status, String(contentType)).toBe(415)
    }
    expect(update).not.toHaveBeenCalled()
  })

  it('answers 400 when the body is not JSON', async () => {
    const { deps } = setup({ user: user('owner') })
    expect((await handleActivation(post(null, { raw: 'brandId=10' }), deps)).status).toBe(400)
  })

  it.each([
    ['no brand number', { mode: 'confirm' }],
    ['a brand number of 0', { brandId: 0, mode: 'confirm' }],
    ['a negative brand number', { brandId: -1, mode: 'confirm' }],
    ['a fraction', { brandId: 1.5, mode: 'confirm' }],
    ['text that is not a number', { brandId: 'abc', mode: 'confirm' }],
    ['a number too big to be exact', { brandId: 9_007_199_254_740_993, mode: 'confirm' }],
    ['no mode', { brandId: 10 }],
    ['an unknown mode', { brandId: 10, mode: 'activate' }],
    ['a mode in capitals', { brandId: 10, mode: 'CONFIRM' }],
    ['the box as text', { brandId: 10, mode: 'confirm', includeNotLive: 'true' }],
    ['the box as a number', { brandId: 10, mode: 'confirm', includeNotLive: 1 }],
    ['a body that is a list', [10]],
    ['null', null],
  ])('answers 400 for %s, and touches nothing', async (_name, body) => {
    const { deps, findByID, update } = setup({ user: user('owner') })
    expect((await handleActivation(post(body), deps)).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('accepts the brand number as plain digits in text', async () => {
    const { deps, findByID } = setup({ user: user('owner') })
    expect((await handleActivation(post({ brandId: '10', mode: 'preview' }), deps)).status).toBe(200)
    expect(findByID.mock.calls[0]).toBeDefined()
  })

  it('does not activate when the mode is only a preview, even with the box ticked', async () => {
    const { deps, update } = setup({ user: user('owner') })
    await handleActivation(post({ brandId: 10, mode: 'preview', includeNotLive: true }), deps)
    expect(update).not.toHaveBeenCalled()
  })
})

describe('every answer', () => {
  it('is JSON and is never stored by a cache', async () => {
    for (const request of [post({ brandId: 10, mode: 'preview' }), post({ brandId: 10, mode: 'confirm' }), post({})]) {
      const response = await handleActivation(request, setup({ user: user('owner') }).deps)
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
  })
})

describe('route.ts', () => {
  const payloadAuth = vi.fn()
  const found = vi.fn()
  const listed = vi.fn()
  const updated = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    for (const fn of [payloadAuth, found, listed, updated]) fn.mockReset()
    vi.doMock('@payload-config', () => ({ default: Promise.resolve({}) }))
    vi.doMock('payload', () => ({
      getPayload: async () => ({ auth: payloadAuth, findByID: found, find: listed, update: updated }),
    }))
  })

  it('exports POST and nothing else that answers a request', async () => {
    const route = await import('@/app/api/activation/route')
    expect(typeof route.POST).toBe('function')
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) expect(route, method).not.toHaveProperty(method)
  })

  it('answers 401 when Payload finds nobody, and 403 for an editor and a sales user', async () => {
    const { POST } = await import('@/app/api/activation/route')
    const request = post({ brandId: 10, mode: 'confirm' })
    payloadAuth.mockResolvedValue({ user: null })
    expect((await POST(request)).status).toBe(401)
    expect(payloadAuth.mock.calls[0][0].headers).toBe(request.headers)
    for (const role of ['editor', 'sales']) {
      payloadAuth.mockResolvedValue({ user: { id: 1, role, email: `${role}@example.test` } })
      expect((await POST(post({ brandId: 10, mode: 'confirm' }))).status, role).toBe(403)
    }
    expect(found).not.toHaveBeenCalled()
    expect(updated).not.toHaveBeenCalled()
  })

  it('previews for the owner through the same wiring', async () => {
    const { POST } = await import('@/app/api/activation/route')
    payloadAuth.mockResolvedValue({ user: { id: 1, role: 'owner', email: 'owner@example.test' } })
    found.mockResolvedValue({ id: 10, handle: 'sample-atelier', status: 'draft' })
    listed.mockResolvedValue({ docs: [watch(1)], hasNextPage: false })
    const { status, body } = await read(await POST(post({ brandId: 10, mode: 'preview' })))
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, mode: 'preview', counts: { activate: 1 } })
    expect(updated).not.toHaveBeenCalled()
  })
})
