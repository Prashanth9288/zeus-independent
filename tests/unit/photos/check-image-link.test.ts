// A-1.7: the save hook that checks a photo link (PRD ADM-3). A new or changed link is saved only if Shopify answers a
// HEAD request for it with 200 and an image content type; an unchanged link is not asked again, so a take-down still
// works after the link has died; and only cdn.shopify.com is ever fetched.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { headRequest, HEAD_TIMEOUT_MS, makeCheckImageLink, type HeadAnswer } from '@/hooks/check-image-link'

const GOOD = 'https://cdn.shopify.com/s/files/1/0001/photo.jpg'
const answer = (status: number | null, contentType: string | null = 'image/jpeg'): HeadAnswer => ({ status, contentType })

// The hook is called by Payload with more arguments than it reads; only these three matter here.
type HookArgs = { data: Record<string, unknown>; originalDoc?: Record<string, unknown>; operation: 'create' | 'update' }
const run = (hook: ReturnType<typeof makeCheckImageLink>, args: HookArgs) => Promise.resolve(hook(args as never))

afterEach(() => vi.unstubAllGlobals())

describe('check-image-link: a new link', () => {
  it('is saved when Shopify answers 200 with an image', async () => {
    const head = vi.fn(async () => answer(200))
    const data = { url: GOOD, credit: 'Studio' }
    await expect(run(makeCheckImageLink(head), { data, operation: 'create' })).resolves.toBe(data)
    expect(head).toHaveBeenCalledExactlyOnceWith(GOOD)
  })

  it.each([
    ['a 404', answer(404)],
    ['a 403', answer(403)],
    ['a redirect', answer(302)],
    ['no answer at all', answer(null, null)],
    ['a page that is not an image', answer(200, 'text/html; charset=utf-8')],
    ['an answer with no content type', answer(200, null)],
  ])('is refused on %s, with a plain message that does not repeat the link', async (_name, reply) => {
    const hook = makeCheckImageLink(async () => reply)
    const failure = await run(hook, { data: { url: GOOD }, operation: 'create' }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message.length).toBeGreaterThan(10)
    expect(message).not.toContain('cdn.shopify.com/s/files')
    expect((failure as { status?: number }).status).toBe(400)
  })

  it.each([
    'http://cdn.shopify.com/a.jpg',
    'https://evil.example.com/a.jpg',
    'https://cdn.shopify.com.evil.example/a.jpg',
    'https://cdn.shopify.com@evil.example/a.jpg',
    'https://cdn.shopify.com:8443/a.jpg',
    'https://127.0.0.1/a.jpg',
    'https://cdn.shopify.com/a b.jpg',
    'https://cdn.shopify.com/s/files\\a.jpg',
    'file:///etc/passwd',
    'not a link',
  ])('is refused without any request when the address is wrong: %s', async (url) => {
    const head = vi.fn(async () => answer(200))
    await expect(run(makeCheckImageLink(head), { data: { url }, operation: 'create' })).rejects.toThrow()
    expect(head).not.toHaveBeenCalled()
  })

  it('does nothing when the record carries no link at all (the table makes the link required before this runs)', async () => {
    const head = vi.fn(async () => answer(200))
    const data = { credit: 'Studio' }
    await expect(run(makeCheckImageLink(head), { data, operation: 'create' })).resolves.toBe(data)
    expect(head).not.toHaveBeenCalled()
  })
})

describe('check-image-link: an existing record', () => {
  it('does not ask again when the link is unchanged, so a take-down works after the link died', async () => {
    const head = vi.fn(async () => answer(404))
    const data = { permission: 'removed_on_request' }
    await expect(run(makeCheckImageLink(head), { data, originalDoc: { url: GOOD }, operation: 'update' })).resolves.toBe(data)
    expect(head).not.toHaveBeenCalled()
  })

  it('does not ask again when the same link is sent back unchanged', async () => {
    const head = vi.fn(async () => answer(404))
    const data = { url: GOOD, alt: 'new alt text' }
    await expect(run(makeCheckImageLink(head), { data, originalDoc: { url: GOOD }, operation: 'update' })).resolves.toBe(data)
    expect(head).not.toHaveBeenCalled()
  })

  it('asks again when the link changes, and refuses the new one if it is dead', async () => {
    const other = 'https://cdn.shopify.com/s/files/1/0001/other.jpg'
    const head = vi.fn(async () => answer(404))
    await expect(
      run(makeCheckImageLink(head), { data: { url: other }, originalDoc: { url: GOOD }, operation: 'update' }),
    ).rejects.toThrow()
    expect(head).toHaveBeenCalledExactlyOnceWith(other)
  })

  it('accepts a changed link that answers 200 with an image', async () => {
    const other = 'https://cdn.shopify.com/s/files/1/0001/other.png'
    const data = { url: other }
    await expect(
      run(makeCheckImageLink(async () => answer(200, 'IMAGE/PNG')), { data, originalDoc: { url: GOOD }, operation: 'update' }),
    ).resolves.toBe(data)
  })

  it('does not trust a changed link just because the old one was fine', async () => {
    const head = vi.fn(async () => answer(200))
    await expect(
      run(makeCheckImageLink(head), { data: { url: 'https://evil.example.com/a.jpg' }, originalDoc: { url: GOOD }, operation: 'update' }),
    ).rejects.toThrow()
    expect(head).not.toHaveBeenCalled()
  })
})

describe('headRequest: the one request this hook makes', () => {
  it('sends a HEAD request that does not follow redirects and gives up after a timeout', async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } }))
    vi.stubGlobal('fetch', fetchSpy)
    await expect(headRequest(GOOD)).resolves.toEqual({ status: 200, contentType: 'image/webp' })
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [calledUrl, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(calledUrl).toBe(GOOD)
    expect(init.method).toBe('HEAD')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(HEAD_TIMEOUT_MS).toBeGreaterThan(0)
    expect(HEAD_TIMEOUT_MS).toBeLessThanOrEqual(15_000)
  })

  it('sends no cookies or other credentials', async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    await headRequest(GOOD)
    const init = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.credentials === undefined || init.credentials === 'omit').toBe(true)
    expect(init.headers).toBeUndefined()
  })

  it('reports no answer, instead of throwing, when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down') }))
    await expect(headRequest(GOOD)).resolves.toEqual({ status: null, contentType: null })
  })

  it('reports a missing content type as null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    await expect(headRequest(GOOD)).resolves.toEqual({ status: 200, contentType: null })
  })
})
