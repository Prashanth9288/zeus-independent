// A-2.7 (PRD ADM-3, guide section 8.2): the upload endpoint behind the photo screen. It judges the caller first, puts the
// picture into the DEV store's Shopify Files (never the live one), and answers with the link only. Shopify is faked and
// every value is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAX_UPLOAD_BYTES } from '@/server/photos/upload-limit'
import { handlePhotoUpload, plainFileName, type PhotoUploadDeps } from '@/server/photos/upload-request'
import type { Role } from '@/access/roles'

import { CDN_URL, PICTURES, SHOP, TOKEN, fakeShopify, fakeSleep, type FakeOptions } from './fake-shopify'

const ADDRESS = 'https://example.com/pictures/sample-watch.jpg'
const SOURCE = 'https://example.com/press'
const LIVE_SHOP = 'zi-live-made-up.myshopify.com'
const LIVE_TOKEN = 'shpat_made_up_live_0000000000000'

const env = { SHOPIFY_DEV_SHOP: SHOP, SHOPIFY_DEV_WRITE_TOKEN: TOKEN, SHOPIFY_SHOP: LIVE_SHOP }

type Fields = Record<string, string | File | undefined>

const picture = (name = 'photo.jpg', bytes: Uint8Array = PICTURES.jpeg): File =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'image/jpeg' })

const form = (changes: Fields = {}): FormData => {
  const fields: Fields = {
    brandId: '3',
    alt: 'Sample watch, front',
    credit: 'Sample Brand archive',
    sourceUrl: SOURCE,
    file: picture(),
    ...changes,
  }
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) data.append(name, value)
  return data
}

const post = (body: BodyInit = form(), headers: Record<string, string> = {}): Request =>
  new Request('http://localhost:3000/api/photos/upload', { method: 'POST', body, headers })

function setup(role: Role | null = 'editor', options: FakeOptions = {}, settings: Record<string, string> = env) {
  const shopify = fakeShopify(options)
  const authenticate = vi.fn(async () => (role === null ? null : { id: 2, role }))
  const findBrandHandle = vi.fn(async (brandId: number) => (brandId === 3 ? 'sample-atelier' : null))
  const deps: PhotoUploadDeps = {
    authenticate,
    findBrandHandle,
    env: settings,
    fetch: shopify.fetch,
    sleep: fakeSleep().sleep,
  }
  return { deps, shopify, authenticate, findBrandHandle }
}

const bodyOf = async (response: Response) => (await response.json()) as { ok?: boolean; url?: string; error?: string }

describe('who may upload', () => {
  it('answers 401 to nobody, before the body is read and before Shopify is called', async () => {
    const { deps, shopify, authenticate } = setup(null)
    const request = post()
    const response = await handlePhotoUpload(request, deps)
    expect(response.status).toBe(401)
    expect(authenticate).toHaveBeenCalledWith(request.headers)
    expect(request.bodyUsed).toBe(false)
    expect(shopify.calls).toHaveLength(0)
  })

  it.each(['sales', 'system'] as const)('answers 403 to %s: both catalogue:write and admin:login are needed', async (role) => {
    const { deps, shopify } = setup(role)
    const request = post()
    expect((await handlePhotoUpload(request, deps)).status).toBe(403)
    expect(request.bodyUsed).toBe(false)
    expect(shopify.calls).toHaveLength(0)
  })

  it.each(['owner', 'editor'] as const)('lets the %s upload', async (role) => {
    const { deps } = setup(role)
    expect((await handlePhotoUpload(post(), deps)).status).toBe(200)
  })
})

describe('an upload', () => {
  it('puts a file into the dev store and answers with the link only', async () => {
    const { deps, shopify } = setup()
    const response = await handlePhotoUpload(post(), deps)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await bodyOf(response)).toEqual({ ok: true, url: CDN_URL })
    // Staged upload, the bytes, the file record, then three looks until Shopify says it is ready.
    expect(shopify.calls.map((call) => call.operation)).toEqual(['staged', 'target', 'create', 'node', 'node', 'node'])
    for (const call of [...shopify.ofKind('staged'), ...shopify.ofKind('create')]) {
      expect(call.url.startsWith(`https://${SHOP}/admin/api/`)).toBe(true)
    }
  })

  it('accepts a photo sent in pieces without a length', async () => {
    const whole = post()
    const request = new Request(whole.url, {
      method: 'POST',
      body: whole.body,
      headers: { 'content-type': whole.headers.get('content-type') as string },
      duplex: 'half',
    } as RequestInit)
    expect(request.headers.get('content-length')).toBeNull()
    const { deps } = setup()
    expect(await bodyOf(await handlePhotoUpload(request, deps))).toEqual({ ok: true, url: CDN_URL })
  })

  it('fetches by address: Shopify is given the address, and nothing is uploaded from here', async () => {
    const { deps, shopify } = setup()
    const response = await handlePhotoUpload(post(form({ file: undefined, address: ADDRESS })), deps)
    expect(response.status).toBe(200)
    expect(shopify.ofKind('staged')).toHaveLength(0)
    expect(shopify.ofKind('target')).toHaveLength(0)
    expect(JSON.stringify(shopify.ofKind('create')[0].variables)).toContain(ADDRESS)
  })

  it('never writes to the live store, even with the live settings present', async () => {
    const settings = { ...env, SHOPIFY_SHOP: LIVE_SHOP, SHOPIFY_LIVE_WRITE_TOKEN: LIVE_TOKEN }
    const { deps, shopify } = setup('owner', {}, settings)
    expect((await handlePhotoUpload(post(form({ live: 'true' })), deps)).status).toBe(200)
    for (const call of shopify.calls) {
      expect(call.url).not.toContain(LIVE_SHOP)
      expect(JSON.stringify(call.init.headers)).not.toContain(LIVE_TOKEN)
    }
  })

  it('accepts an everyday file name by sending Shopify a plain one', async () => {
    const { deps, shopify } = setup()
    const response = await handlePhotoUpload(post(form({ file: picture('Sample Watch (1).JPG') })), deps)
    expect(response.status).toBe(200)
    expect(JSON.stringify(shopify.ofKind('staged')[0].variables)).toContain('Sample-Watch-1-.JPG')
  })
})

describe('plainFileName', () => {
  it.each([
    ['photo.jpg', 'photo.jpg'],
    ['Sample Watch (1).JPG', 'Sample-Watch-1-.JPG'],
    ['.hidden.png', 'hidden.png'],
    ['фото.jpg', 'photo.jpg'],
    ['no extension', 'no-extension'],
    [`${'a'.repeat(300)}.webp`, `${'a'.repeat(100)}.webp`],
  ])('%s becomes %s', (given, plain) => {
    expect(plainFileName(given)).toBe(plain)
  })
})

describe('a request that is refused', () => {
  const refused = async (request: Request, status: number, role: Role = 'editor') => {
    const { deps, shopify } = setup(role)
    const response = await handlePhotoUpload(request, deps)
    expect(response.status).toBe(status)
    expect(shopify.calls).toHaveLength(0)
    return bodyOf(response)
  }

  it('is not a multipart form (415)', async () => {
    await refused(post(JSON.stringify({ brandId: 3 }), { 'content-type': 'application/json' }), 415)
  })

  it('says it is larger than the limit, before it is read (413)', async () => {
    const request = post(form(), {
      'content-type': 'multipart/form-data; boundary=x',
      'content-length': String(MAX_UPLOAD_BYTES + 1024 * 1024),
    })
    await refused(request, 413)
    expect(request.bodyUsed).toBe(false)
  })

  // Issue 121: a request sent in pieces has no Content-Length, so only counting the bytes can stop it.
  it('is sent in pieces, says no length and is over the limit: reading stops at the limit (413)', async () => {
    const piece = new Uint8Array(1024 * 1024)
    let sent = 0
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        sent += 1
        if (sent > 60) controller.close()
        else controller.enqueue(piece)
      },
    })
    const request = new Request('http://localhost:3000/api/photos/upload', {
      method: 'POST',
      body,
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      duplex: 'half',
    } as RequestInit)
    expect(request.headers.get('content-length')).toBeNull()
    const answer = await refused(request, 413)
    expect(answer.error).toContain('9 MB')
    expect(sent).toBeLessThan(15)
  })

  it('holds a file over the limit (413)', async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1)
    big.set(PICTURES.jpeg)
    const answer = await refused(post(form({ file: picture('big.jpg', big) })), 413)
    expect(answer.error).toContain('9 MB')
  })

  it.each([
    ['both a file and an address', { address: ADDRESS }],
    ['neither a file nor an address', { file: undefined }],
    ['no brand', { brandId: undefined }],
    ['a brand that is not a number', { brandId: 'abc' }],
  ])('has %s (400)', async (_name, changes) => {
    await refused(post(form(changes as Fields)), 400)
  })

  it('has a body that cannot be read as a form (400)', async () => {
    await refused(post('not a form', { 'content-type': 'multipart/form-data; boundary=x' }), 400)
  })

  it('names a brand that does not exist (404)', async () => {
    await refused(post(form({ brandId: '99' })), 404)
  })

  it.each([
    ['credit', { credit: '' }],
    ['alt text', { alt: ' ' }],
    ['source', { sourceUrl: 'not a link' }],
    ['picture', { file: picture('photo.jpg', PICTURES.text) }],
    ['address', { file: undefined, address: 'http://example.com/a.jpg' }],
  ])('has a bad %s (422, with the reason)', async (name, changes) => {
    const answer = await refused(post(form(changes as Fields)), 422)
    expect(answer.error?.toLowerCase()).toContain(name === 'picture' ? 'supported picture' : name)
  })
})

describe('when the server or Shopify cannot do it', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['no dev store is set', {}],
    ['there is no write token', { SHOPIFY_DEV_SHOP: SHOP, SHOPIFY_SHOP: LIVE_SHOP }],
    ['the live store is not named', { SHOPIFY_DEV_SHOP: SHOP, SHOPIFY_DEV_WRITE_TOKEN: TOKEN }],
    ['the dev store is the live store', { ...env, SHOPIFY_SHOP: SHOP }],
    ['the shop folder setting is wrong', { ...env, ZI_SHOP_FILES_PREFIX: 'not-a-folder' }],
  ])('answers 503 when %s, without calling Shopify', async (_name, settings) => {
    const { deps, shopify } = setup('editor', {}, settings as Record<string, string>)
    const response = await handlePhotoUpload(post(), deps)
    expect(response.status).toBe(503)
    expect((await bodyOf(response)).error).toMatch(/not set up/i)
    expect(shopify.calls).toHaveLength(0)
  })

  it('answers 502 with a plain message when Shopify refuses, and keeps the token out of the reply and the log', async () => {
    const { deps } = setup('editor', { rejectWith: new Error(`connect failed for ${TOKEN}`) })
    const response = await handlePhotoUpload(post(), deps)
    expect(response.status).toBe(502)
    const text = await response.text()
    expect(text).not.toContain(TOKEN)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(TOKEN)
  })

  it('answers 502 when the link Shopify reports is outside this shop folder', async () => {
    const settings = { ...env, ZI_SHOP_FILES_PREFIX: '/s/files/1/9999/9999/9999/' }
    const { deps } = setup('editor', {}, settings)
    expect((await handlePhotoUpload(post(), deps)).status).toBe(502)
  })

  it('answers 500 with a plain message when something else breaks', async () => {
    const { deps, findBrandHandle } = setup()
    findBrandHandle.mockRejectedValueOnce(new Error('postgres://user:secret@host/db refused'))
    const response = await handlePhotoUpload(post(), deps)
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('secret')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('secret')
  })
})

describe('route.ts', () => {
  const payloadAuth = vi.fn()
  const findByID = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    payloadAuth.mockReset()
    findByID.mockReset()
    vi.doMock('@payload-config', () => ({ default: Promise.resolve({}) }))
    vi.doMock('payload', () => ({ getPayload: async () => ({ auth: payloadAuth, findByID }) }))
  })

  it('exports POST and nothing else that answers a request', async () => {
    const route = await import('@/app/api/photos/upload/route')
    expect(typeof route.POST).toBe('function')
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) expect(route, method).not.toHaveProperty(method)
  })

  it('signs the caller in with Payload, and looks the brand up as that caller', async () => {
    const user = { id: 2, role: 'editor' }
    payloadAuth.mockResolvedValue({ user })
    findByID.mockResolvedValue(null)
    const { POST } = await import('@/app/api/photos/upload/route')
    const request = post()
    expect((await POST(request)).status).toBe(404)
    expect(payloadAuth.mock.calls[0][0].headers).toBe(request.headers)
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'brands', id: 3, user, overrideAccess: false, disableErrors: true }),
    )
  })

  it('answers 401 when Payload finds no signed-in user', async () => {
    payloadAuth.mockResolvedValue({ user: null })
    const { POST } = await import('@/app/api/photos/upload/route')
    expect((await POST(post())).status).toBe(401)
    expect(findByID).not.toHaveBeenCalled()
  })
})
