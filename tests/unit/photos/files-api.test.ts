// A-2.6: the small Shopify Admin client the photo writer uses: stagedUploadsCreate, the upload to the staged target,
// fileCreate, and polling a file until it is READY. It is given its fetch, so these tests never touch the network.
//
// What matters most: the write token goes to the shop's Admin API and nowhere else; no answer is followed to another
// address; a failed write is never repeated on its own (a repeated create could make a second file); and no error
// message holds the token.
import { describe, expect, it } from 'vitest'

import { SHOPIFY_API_VERSION, ShopifyFilesError, createFilesClient } from '@/server/shopify/files-api'

import { CDN_URL, RESOURCE_URL, SHOP, TARGET_URL, TOKEN, fakeShopify, fakeSleep } from './fake-shopify'

const clientFor = (fake: ReturnType<typeof fakeShopify>, sleep = fakeSleep()) =>
  createFilesClient({ shop: SHOP, token: TOKEN, fetch: fake.fetch, sleep: sleep.sleep })

async function failure(promise: Promise<unknown>): Promise<ShopifyFilesError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(ShopifyFilesError)
    return error as ShopifyFilesError
  }
  throw new Error('expected a ShopifyFilesError')
}

describe('createFilesClient', () => {
  it.each(['zi-dev-test', 'zi-dev-test.myshopify.com.evil.test', 'https://zi-dev-test.myshopify.com', 'zeuskicks.com', ''])(
    'refuses a shop written as %j, and never repeats it',
    (shop) => {
      const fake = fakeShopify()
      let message = ''
      try {
        createFilesClient({ shop, token: TOKEN, fetch: fake.fetch })
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toMatch(/myshopify\.com/)
      if (shop) expect(message).not.toContain(shop)
    },
  )

  it('refuses an empty token, and a token that could carry a line break into a header', () => {
    expect(() => createFilesClient({ shop: SHOP, token: '  ', fetch: fakeShopify().fetch })).toThrow(/missing/i)
    for (const token of ['abc\ndef', 'abc def', 'abc\r\nX-Evil: 1', 'tok\u0000en']) {
      expect(() => createFilesClient({ shop: SHOP, token, fetch: fakeShopify().fetch }), JSON.stringify(token)).toThrow(/token/i)
    }
  })

  it('trims spaces around the token before using it', async () => {
    const fake = fakeShopify()
    await createFilesClient({ shop: SHOP, token: `  ${TOKEN} `, fetch: fake.fetch }).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 })
    expect(fake.calls[0].init.headers['X-Shopify-Access-Token']).toBe(TOKEN)
  })
})

describe('every Admin API request', () => {
  it('goes to the shop\'s own graphql address, with the token in the header and nowhere else', async () => {
    const fake = fakeShopify()
    await clientFor(fake).stagedUpload({ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: 1234 })
    const [call] = fake.calls
    expect(call.url).toBe(`https://${SHOP}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`)
    expect(call.init.method).toBe('POST')
    expect(call.init.headers['X-Shopify-Access-Token']).toBe(TOKEN)
    expect(call.init.headers['Content-Type']).toBe('application/json')
    expect(call.init.redirect).toBe('manual')
    expect(call.init.signal).toBeInstanceOf(AbortSignal)
    expect(String(call.init.body)).not.toContain(TOKEN)
    expect(call.url).not.toContain(TOKEN)
  })

  it('pins the API version', () => {
    expect(SHOPIFY_API_VERSION).toMatch(/^20\d\d-(01|04|07|10)$/)
  })
})

describe('stagedUpload', () => {
  it('asks for an IMAGE target with POST and the size as text, and returns the target', async () => {
    const fake = fakeShopify()
    const target = await clientFor(fake).stagedUpload({ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: 1234 })
    expect(fake.calls[0].variables).toEqual({
      input: [{ resource: 'IMAGE', filename: 'photo.jpg', mimeType: 'image/jpeg', httpMethod: 'POST', fileSize: '1234' }],
    })
    expect(target.url).toBe(TARGET_URL)
    expect(target.resourceUrl).toBe(`${TARGET_URL}photo.jpg`)
    expect(target.parameters.map((p) => p.name)).toEqual(['key', 'policy', 'x-goog-signature'])
  })

  it('reports what Shopify says when it refuses the request', async () => {
    const fake = fakeShopify({ userErrors: { staged: [{ field: ['input'], message: 'File size too large' }] } })
    const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
    expect(error.message).toContain('File size too large')
  })

  it('refuses a resource address that is not safe even when the upload address is', async () => {
    for (const resourceUrl of ['http://shopify-staged-uploads.storage.googleapis.com/tmp/1/photo.jpg', 'https://localhost/photo.jpg', 'nonsense']) {
      const fake = fakeShopify({ resourceUrl })
      const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
      expect(error.message, resourceUrl).toMatch(/upload address/i)
    }
  })

  it.each([
    ['plain http', 'http://shopify-staged-uploads.storage.googleapis.com/tmp/1/'],
    ['this computer', 'https://localhost/tmp/1/'],
    ['an IP address', 'https://203.0.113.9/tmp/1/'],
    ['a login part', 'https://user:pw@shopify-staged-uploads.storage.googleapis.com/tmp/1/'],
    ['no address at all', 'not an address'],
    ['an address with a backslash', 'https://shopify-staged-uploads.storage.googleapis.com\\@evil.test/'],
  ])('refuses a staged target on %s, so the pixels are never sent somewhere odd', async (_label, stagedUrl) => {
    // The resource address is a good one here, so it is the upload address that is being judged.
    const fake = fakeShopify({ stagedUrl, resourceUrl: RESOURCE_URL })
    const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
    expect(error.message).toMatch(/upload address/i)
    expect(error.message).not.toContain(stagedUrl)
  })
})

describe('stagedUpload: the upload details', () => {
  it.each([
    ['a text instead of a list', 'nope'],
    ['an empty list', []],
    ['an entry that is not an object', ['key']],
    ['an entry that is null', [null]],
    ['an entry with no value', [{ name: 'key' }]],
    ['an entry with no name', [{ value: 'x' }]],
    ['an entry whose name is a number', [{ name: 1, value: 'x' }]],
    ['one good entry and one bad one', [{ name: 'key', value: 'x' }, { name: 'policy' }]],
  ])('refuses %s, and sends nothing to the target', async (_label, parameters) => {
    const fake = fakeShopify({ parameters })
    const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
    expect(error.message).toMatch(/upload details/i)
    expect(fake.ofKind('target')).toHaveLength(0)
  })
})

describe('putToTarget', () => {
  const file = { filename: 'photo.jpg', mimeType: 'image/jpeg', bytes: Uint8Array.from([1, 2, 3, 4]) }

  it('sends the parameters in order and the file last, and sends no token to the target', async () => {
    const fake = fakeShopify()
    const client = clientFor(fake)
    const target = await client.stagedUpload({ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: 4 })
    await client.putToTarget(target, file)
    const call = fake.ofKind('target')[0]
    expect(call.url).toBe(TARGET_URL)
    expect(call.init.method).toBe('POST')
    expect(call.init.redirect).toBe('manual')
    expect(Object.keys(call.init.headers).map((key) => key.toLowerCase())).not.toContain('x-shopify-access-token')
    expect(JSON.stringify(call.init.headers)).not.toContain(TOKEN)
    const form = call.init.body as FormData
    expect(form).toBeInstanceOf(FormData)
    const entries = [...form.entries()]
    expect(entries.map(([name]) => name)).toEqual(['key', 'policy', 'x-goog-signature', 'file'])
    const upload = entries[3][1] as File
    expect(upload.name).toBe('photo.jpg')
    expect(upload.type).toBe('image/jpeg')
    expect([...new Uint8Array(await upload.arrayBuffer())]).toEqual([1, 2, 3, 4])
  })

  it.each([200, 201, 204])('counts a %i as uploaded', async (targetStatus) => {
    const fake = fakeShopify({ targetStatus })
    const client = clientFor(fake)
    const target = await client.stagedUpload({ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: 4 })
    await expect(client.putToTarget(target, file)).resolves.toBeUndefined()
  })

  it.each([301, 302, 400, 403, 500])('refuses a %i from the target, and does not try again', async (targetStatus) => {
    const fake = fakeShopify({ targetStatus })
    const client = clientFor(fake)
    const target = await client.stagedUpload({ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: 4 })
    const error = await failure(client.putToTarget(target, file))
    expect(error.message).toMatch(/upload/i)
    expect(fake.ofKind('target')).toHaveLength(1)
  })
})

describe('createImage', () => {
  it('creates an IMAGE file from the source with its alt text, and never replaces a file', async () => {
    const fake = fakeShopify()
    const created = await clientFor(fake).createImage({ originalSource: `${TARGET_URL}photo.jpg`, alt: 'A made-up watch' })
    expect(created).toEqual({ id: 'gid://shopify/MediaImage/1001', status: 'UPLOADED' })
    expect(fake.calls[0].variables).toEqual({
      files: [
        {
          originalSource: `${TARGET_URL}photo.jpg`,
          contentType: 'IMAGE',
          alt: 'A made-up watch',
          duplicateResolutionMode: 'APPEND_UUID',
        },
      ],
    })
    expect(JSON.stringify(fake.calls[0].variables)).not.toMatch(/REPLACE/)
  })

  it.each(['gid://shopify/Product/1', 'not-an-id', 'gid://shopify/MediaImage/abc', ''])('refuses a file id of %j', async (createdId) => {
    const fake = fakeShopify({ createdId })
    const error = await failure(clientFor(fake).createImage({ originalSource: 'https://example.com/a.jpg', alt: 'x' }))
    expect(error.message).toMatch(/which file/i)
  })

  it('reports what Shopify says when it refuses the file, and does not try again', async () => {
    const fake = fakeShopify({ userErrors: { create: [{ field: ['files', '0', 'originalSource'], message: 'Image URL is invalid' }] } })
    const error = await failure(clientFor(fake).createImage({ originalSource: 'https://example.com/a.jpg', alt: 'x' }))
    expect(error.message).toContain('Image URL is invalid')
    expect(fake.ofKind('create')).toHaveLength(1)
  })
})

describe('waitForImage', () => {
  it('asks again until the file is READY, waiting between asks, and returns the link', async () => {
    const fake = fakeShopify({ polls: ['PROCESSING', 'PROCESSING', 'READY'] })
    const sleeper = fakeSleep()
    const image = await clientFor(fake, sleeper).waitForImage('gid://shopify/MediaImage/1001', { attempts: 5, delayMs: 700 })
    expect(image).toEqual({ url: CDN_URL })
    expect(fake.ofKind('node')).toHaveLength(3)
    expect(sleeper.waits).toEqual([700, 700])
    expect(fake.ofKind('node')[0].variables).toEqual({ id: 'gid://shopify/MediaImage/1001' })
  })

  it('treats UPLOADED like PROCESSING: not ready yet', async () => {
    const fake = fakeShopify({ polls: ['UPLOADED', 'READY'] })
    await expect(clientFor(fake).waitForImage('gid://shopify/MediaImage/1001')).resolves.toEqual({ url: CDN_URL })
  })

  it('stops with Shopify\'s reason when the file FAILED', async () => {
    const fake = fakeShopify({ polls: ['FAILED'], fileErrors: [{ code: 'INVALID_IMAGE', message: 'Image could not be read' }] })
    const error = await failure(clientFor(fake).waitForImage('gid://shopify/MediaImage/1001'))
    expect(error.message).toContain('Image could not be read')
    expect(fake.ofKind('node')).toHaveLength(1)
  })

  it('gives up after the attempts it was given, with a message that says so', async () => {
    const fake = fakeShopify({ polls: ['PROCESSING'] })
    const sleeper = fakeSleep()
    const error = await failure(clientFor(fake, sleeper).waitForImage('gid://shopify/MediaImage/1001', { attempts: 4, delayMs: 10 }))
    expect(error.message).toMatch(/not ready/i)
    // Issue 142, point F1: a slow store looks like this for every picture, so it is not this picture's own trouble. And
    // the file may still finish, so it is never said that nothing was made.
    expect(error).toMatchObject({ onlyThisPicture: false, nothingMade: false })
    expect(fake.ofKind('node')).toHaveLength(4)
    expect(sleeper.waits).toEqual([10, 10, 10])
  })

  it('without settings, asks up to 20 times with a real pause between, and then gives up', async () => {
    const fake = fakeShopify({ polls: ['PROCESSING'] })
    const sleeper = fakeSleep()
    await failure(clientFor(fake, sleeper).waitForImage('gid://shopify/MediaImage/1001'))
    expect(fake.ofKind('node')).toHaveLength(20)
    expect(sleeper.waits).toHaveLength(19)
    expect(sleeper.waits.every((wait) => wait >= 1000)).toBe(true)
  })

  it('without settings, still finds a file that becomes READY on the 20th ask', async () => {
    const fake = fakeShopify({ polls: [...Array(19).fill('PROCESSING'), 'READY'] })
    await expect(clientFor(fake).waitForImage('gid://shopify/MediaImage/1001')).resolves.toEqual({ url: CDN_URL })
    expect(fake.ofKind('node')).toHaveLength(20)
  })

  it('stops when Shopify has no such file', async () => {
    const fake = fakeShopify({ nodeNull: true })
    const error = await failure(clientFor(fake).waitForImage('gid://shopify/MediaImage/1001'))
    expect(error.message).toMatch(/no such file/i)
  })

  it('stops when a READY file has no image link', async () => {
    const fake = fakeShopify({ polls: ['READY'], imageUrl: null })
    const error = await failure(clientFor(fake).waitForImage('gid://shopify/MediaImage/1001'))
    expect(error.message).toMatch(/no image link/i)
  })

  it.each(['', 'not-an-id', 'gid://shopify/Product/1', 'gid://shopify/MediaImage/abc', 'gid://shopify/MediaImage/1; drop'])(
    'refuses to poll for %j',
    async (id) => {
      const fake = fakeShopify()
      await failure(clientFor(fake).waitForImage(id))
      expect(fake.calls).toHaveLength(0)
    },
  )
})

describe('when Shopify or the network goes wrong', () => {
  const cases: [string, Parameters<typeof fakeShopify>[0], RegExp][] = [
    ['a refused token (401)', { graphqlStatus: 401 }, /write_files|token/i],
    ['a refused token (403)', { graphqlStatus: 403 }, /write_files|token/i],
    ['too many requests (429)', { graphqlStatus: 429 }, /slow|busy|try again/i],
    ['a redirect, which is never followed', { graphqlStatus: 302 }, /redirect/i],
    ['a server error', { graphqlStatus: 500 }, /500/],
    ['an answer that is not JSON', { rawBody: '<html>nope</html>' }, /not understand|JSON/i],
    ['an answer that is not an object', { rawBody: '[]' }, /could not be understood/i],
    ['an answer with no data', { rawBody: '{"nothing":1}' }, /no data/i],
    ['a GraphQL error', { graphqlErrors: [{ message: 'Access denied for fileCreate field' }] }, /Access denied/],
    ['a throttled call', { graphqlErrors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] }, /slow|busy|try again/i],
  ]

  it.each(cases)('says what happened after %s', async (_label, options, pattern) => {
    const fake = fakeShopify(options)
    const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
    expect(error.message).toMatch(pattern)
    expect(error.message).not.toContain(TOKEN)
    expect(fake.calls).toHaveLength(1) // nothing is repeated on its own
  })

  it('keeps the token out of an error that the network layer wrote', async () => {
    const fake = fakeShopify({ rejectWith: new Error(`connect failed with header X-Shopify-Access-Token: ${TOKEN}`) })
    const error = await failure(clientFor(fake).createImage({ originalSource: 'https://example.com/a.jpg', alt: 'x' }))
    expect(error.message).toMatch(/could not be reached/i)
    expect(error.message).not.toContain(TOKEN)
    expect(JSON.stringify(error)).not.toContain(TOKEN)
    expect(String((error as { cause?: unknown }).cause ?? '')).not.toContain(TOKEN)
    expect(fake.calls).toHaveLength(1)
  })

  it('keeps the token out of a GraphQL error that echoes it', async () => {
    const fake = fakeShopify({ graphqlErrors: [{ message: `Invalid token ${TOKEN}` }] })
    const error = await failure(clientFor(fake).stagedUpload({ filename: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1 }))
    expect(error.message).not.toContain(TOKEN)
  })
})
