// A-1.8: the take-down endpoint (src/app/api/photos/take-down/route.ts). It checks the caller first: only a signed-in
// owner or editor may take a photo down; anyone else gets 401 (nobody signed in) or 403 (guide section 8.2).
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { handleTakeDown } from '@/server/photos/take-down-request'
import type { Caller, PhotosPayload } from '@/server/photos/take-down'

type Role = 'owner' | 'editor' | 'sales' | 'system'
const caller = (role: Role): Caller => ({ id: 3, email: 'staff@example.test', role })

function setup(options: { user?: Caller | null; photos?: Record<string, { id: number; permission: string }> } = {}) {
  const stored = new Map(Object.entries(options.photos ?? { '5': { id: 5, permission: 'public_credited' } }))
  const findByID = vi.fn(async ({ id }: { id: number | string }) => stored.get(String(id)) ?? null)
  const update = vi.fn(async ({ id, data }: { id: number | string; data: { permission: string } }) => {
    Object.assign(stored.get(String(id)) as object, data)
  })
  const authenticate = vi.fn(async (_headers: Headers) => (options.user === undefined ? null : options.user))
  const payload = { findByID, update } as unknown as PhotosPayload
  return { deps: { authenticate, payload }, authenticate, findByID, update, stored }
}

const post = (body: unknown, init: { contentType?: string | null; raw?: string } = {}) => {
  const headers = new Headers()
  if (init.contentType !== null) headers.set('content-type', init.contentType ?? 'application/json')
  return new Request('http://localhost/api/photos/take-down', {
    method: 'POST',
    headers,
    body: init.raw ?? JSON.stringify(body),
  })
}

const read = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> })

describe('the caller is checked first', () => {
  it('answers 401 when nobody is signed in, without reading the body or touching a photo', async () => {
    const { deps, findByID, update } = setup({ user: null })
    // The body is not even valid JSON: a 401 (not a 400) proves the caller was judged before the body.
    const { status, body } = await read(await handleTakeDown(post(null, { raw: '{{{' }), deps))
    expect(status).toBe(401)
    expect(typeof body.error).toBe('string')
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it.each<Role>(['sales', 'system'])('answers 403 for the %s role, without touching a photo', async (role) => {
    const { deps, findByID, update } = setup({ user: caller(role) })
    const { status, body } = await read(await handleTakeDown(post({ photoId: 5 }), deps))
    expect(status).toBe(403)
    expect(typeof body.error).toBe('string')
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('answers 403 for a signed-in user with no role', async () => {
    const { deps, update } = setup({ user: { id: 3, role: null } })
    expect((await handleTakeDown(post({ photoId: 5 }), deps)).status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })

  it('hands the request headers (with the login cookie) to the sign-in check', async () => {
    const { deps, authenticate } = setup({ user: null })
    const request = post({ photoId: 5 })
    await handleTakeDown(request, deps)
    expect(authenticate).toHaveBeenCalledExactlyOnceWith(request.headers)
  })
})

describe('an owner or an editor takes a photo down', () => {
  it.each<Role>(['owner', 'editor'])('%s: 200, the photo is hidden and the record stays', async (role) => {
    const { deps, stored, update } = setup({ user: caller(role) })
    const { status, body } = await read(await handleTakeDown(post({ photoId: 5 }), deps))
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, status: 'removed' })
    expect(update).toHaveBeenCalledOnce()
    expect(stored.get('5')).toEqual({ id: 5, permission: 'removed_on_request' })
  })

  it('accepts the photo number as text (the admin screen may hold it as text)', async () => {
    const { deps, stored } = setup({ user: caller('editor') })
    expect((await handleTakeDown(post({ photoId: '5' }), deps)).status).toBe(200)
    expect(stored.get('5')?.permission).toBe('removed_on_request')
  })

  it('a repeat is answered 200 and writes nothing more', async () => {
    const { deps, update } = setup({ user: caller('owner'), photos: { '5': { id: 5, permission: 'removed_on_request' } } })
    const { status, body } = await read(await handleTakeDown(post({ photoId: 5 }), deps))
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, status: 'already_removed' })
    expect(update).not.toHaveBeenCalled()
  })

  it('answers 404 for a photo that does not exist', async () => {
    const { deps, update } = setup({ user: caller('owner') })
    const { status } = await read(await handleTakeDown(post({ photoId: 404 }), deps))
    expect(status).toBe(404)
    expect(update).not.toHaveBeenCalled()
  })
})

describe('a request that is not well formed', () => {
  it('answers 415 when the body is not sent as JSON (a plain form post from another site cannot be)', async () => {
    const { deps, update } = setup({ user: caller('owner') })
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', null]) {
      expect((await handleTakeDown(post({ photoId: 5 }, { contentType }), deps)).status, String(contentType)).toBe(415)
    }
    expect(update).not.toHaveBeenCalled()
  })

  it('accepts a JSON content type with a charset', async () => {
    const { deps } = setup({ user: caller('owner') })
    expect((await handleTakeDown(post({ photoId: 5 }, { contentType: 'application/json; charset=utf-8' }), deps)).status).toBe(200)
  })

  it('answers 400 when the body is not JSON', async () => {
    const { deps, update } = setup({ user: caller('owner') })
    expect((await handleTakeDown(post(null, { raw: 'photoId=5' }), deps)).status).toBe(400)
    expect(update).not.toHaveBeenCalled()
  })

  it.each([
    ['no photo number', {}],
    ['a body that is not an object', [5]],
    ['null', null],
    ['zero', { photoId: 0 }],
    ['a negative number', { photoId: -3 }],
    ['a fraction', { photoId: 1.5 }],
    ['not a number', { photoId: Number.NaN }],
    ['empty text', { photoId: '' }],
    ['text that is not a number', { photoId: 'five' }],
    ['text with a sign', { photoId: '-5' }],
    ['text with a leading zero', { photoId: '05' }],
    ['text with spaces', { photoId: ' 5 ' }],
    ['a number too big to be exact', { photoId: 9_007_199_254_740_993 }],
    ['text too big to be exact', { photoId: '99999999999999999999' }],
    ['true', { photoId: true }],
    ['an object', { photoId: { id: 5 } }],
    ['a list', { photoId: [5] }],
  ])('answers 400 for %s, and touches no photo', async (_name, body) => {
    const { deps, findByID, update } = setup({ user: caller('owner') })
    expect((await handleTakeDown(post(body), deps)).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})

describe('a failure inside the service', () => {
  it('answers 500 with a plain message and does not leak what went wrong', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { deps } = setup({ user: caller('owner') })
    deps.payload = {
      findByID: async () => {
        throw new Error('connection to db.internal.example:5432 refused (password=hunter2)')
      },
      update: async () => undefined,
    } as unknown as PhotosPayload
    const response = await handleTakeDown(post({ photoId: 5 }), deps)
    const text = await response.text()
    expect(response.status).toBe(500)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('db.internal')
  })
})

describe('every answer', () => {
  it('is JSON and is never stored by a cache', async () => {
    const { deps } = setup({ user: caller('owner') })
    for (const response of [
      await handleTakeDown(post({ photoId: 5 }), deps),
      await handleTakeDown(post({ photoId: 404 }), deps),
      await handleTakeDown(post({}), deps),
    ]) {
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
  })
})

// The route file itself: thin, POST only, and it signs the caller in with Payload's own check (cookie and CSRF rules
// included) rather than reading a cookie by hand.
describe('route.ts', () => {
  const payloadAuth = vi.fn()
  const found = vi.fn()
  const updated = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    payloadAuth.mockReset()
    found.mockReset()
    updated.mockReset()
    vi.doMock('@payload-config', () => ({ default: Promise.resolve({}) }))
    vi.doMock('payload', () => ({
      getPayload: async () => ({ auth: payloadAuth, findByID: found, update: updated }),
    }))
  })

  it('exports POST and nothing else that answers a request', async () => {
    const route = await import('@/app/api/photos/take-down/route')
    expect(typeof route.POST).toBe('function')
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) expect(route, method).not.toHaveProperty(method)
  })

  it('answers 401 when Payload finds no signed-in user', async () => {
    payloadAuth.mockResolvedValue({ user: null })
    const { POST } = await import('@/app/api/photos/take-down/route')
    const request = post({ photoId: 5 })
    expect((await POST(request)).status).toBe(401)
    expect(payloadAuth).toHaveBeenCalledOnce()
    expect(payloadAuth.mock.calls[0][0].headers).toBe(request.headers)
    expect(updated).not.toHaveBeenCalled()
  })

  it('answers 403 for a sales user and 200 for an editor, through the same wiring', async () => {
    const { POST } = await import('@/app/api/photos/take-down/route')
    payloadAuth.mockResolvedValue({ user: { id: 1, role: 'sales', email: 'sales@example.test' } })
    expect((await POST(post({ photoId: 5 }))).status).toBe(403)
    expect(updated).not.toHaveBeenCalled()

    payloadAuth.mockResolvedValue({ user: { id: 2, role: 'editor', email: 'editor@example.test' } })
    found.mockResolvedValue({ id: 5, permission: 'public_credited' })
    expect((await POST(post({ photoId: 5 }))).status).toBe(200)
    expect(updated).toHaveBeenCalledOnce()
    expect(updated.mock.calls[0][0]).toMatchObject({ collection: 'images', id: 5, data: { permission: 'removed_on_request' } })
  })
})
