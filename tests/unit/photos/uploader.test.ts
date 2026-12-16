// A-2.6 (PRD ADM-3, PIPE-3): the shared uploader. It puts a picture into Shopify Files, from a file or from a web
// address, keeps its alt text, credit and source, and returns only the link (never the pixels) for the photos table.
//
// Everything runs on a pretend Shopify (tests/unit/photos/fake-shopify.ts): no network, no real token, no store.
import { describe, expect, it, vi } from 'vitest'

import { imageLinkProblem } from '@/domain/rules/image-link'
import { MAX_FILE_BYTES, PhotoRefused, planUpload, uploadPhoto, type PhotoRequest } from '@/server/photos/uploader'
import type { WriteTarget } from '@/server/photos/write-guard'
import { ShopifyFilesError } from '@/server/shopify/files-api'

import { CDN_URL, PICTURES, RESOURCE_URL, SHOP, TOKEN, fakeShopify, fakeSleep } from './fake-shopify'

const DEV: WriteTarget = { mode: 'dev', shop: SHOP, token: TOKEN, apply: true }
const DRY: WriteTarget = { mode: 'dev', shop: SHOP, token: null, apply: false }

const fileRequest = (over: Partial<PhotoRequest> = {}, bytes: Uint8Array = PICTURES.jpeg, filename = 'photo.jpg'): PhotoRequest => ({
  brand: 'sample-atelier',
  source: { kind: 'file', filename, bytes },
  alt: 'A made-up watch on a white table',
  credit: 'Sample Atelier',
  sourceUrl: 'https://example.com/photos/sample',
  ...over,
})
const addressRequest = (url = 'https://example.com/photos/sample.jpg', over: Partial<PhotoRequest> = {}): PhotoRequest => ({
  ...fileRequest(over),
  source: { kind: 'address', url },
})

function run(request: PhotoRequest, fake = fakeShopify(), extra: Partial<Parameters<typeof uploadPhoto>[2]> = {}, target = DEV) {
  const sleeper = fakeSleep()
  return {
    fake,
    sleeper,
    result: uploadPhoto(request, target, { fetch: fake.fetch, sleep: sleeper.sleep, ...extra }),
  }
}
async function refused(promise: Promise<unknown> | (() => unknown)): Promise<PhotoRefused> {
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (error) {
    expect(error).toBeInstanceOf(PhotoRefused)
    return error as PhotoRefused
  }
  throw new Error('expected the picture to be refused')
}

describe('uploading a file', () => {
  it('stages the file, sends it, creates the Shopify file, waits for READY and returns the cdn link', async () => {
    const { fake, result } = run(fileRequest())
    const saved = await result
    expect(fake.calls.map((call) => call.operation)).toEqual(['staged', 'target', 'create', 'node', 'node', 'node'])
    expect(saved).toEqual({
      url: CDN_URL,
      alt: 'A made-up watch on a white table',
      credit: 'Sample Atelier',
      sourceUrl: 'https://example.com/photos/sample',
      fileId: 'gid://shopify/MediaImage/1001',
    })
    expect(fake.ofKind('staged')[0].variables).toMatchObject({
      input: [{ filename: 'photo.jpg', mimeType: 'image/jpeg', fileSize: String(PICTURES.jpeg.length) }],
    })
    expect(fake.ofKind('create')[0].variables).toMatchObject({
      files: [{ originalSource: RESOURCE_URL, alt: 'A made-up watch on a white table' }],
    })
  })

  it('returns a link that passes the photo-link rule', async () => {
    const saved = await run(fileRequest()).result
    expect(imageLinkProblem(saved.url, 200, 'image/jpeg')).toBeUndefined()
  })

  it('works for every picture type, naming the type from the bytes', async () => {
    const cases: [Uint8Array, string, string][] = [
      [PICTURES.jpeg, 'a.jpg', 'image/jpeg'],
      [PICTURES.jpeg, 'a.jpeg', 'image/jpeg'],
      [PICTURES.png, 'a.png', 'image/png'],
      [PICTURES.gif, 'a.gif', 'image/gif'],
      [PICTURES.webp, 'a.webp', 'image/webp'],
      [PICTURES.avif, 'a.avif', 'image/avif'],
      [PICTURES.gif87, 'a.gif', 'image/gif'],
      [PICTURES.avis, 'a.avif', 'image/avif'],
    ]
    for (const [bytes, filename, mimeType] of cases) {
      const fake = fakeShopify()
      await run(fileRequest({}, bytes, filename), fake).result
      expect(fake.ofKind('staged')[0].variables, filename).toMatchObject({ input: [{ mimeType }] })
    }
  })

  it('refuses a name whose extension does not match the bytes, or bytes that are no picture', async () => {
    const png = fileRequest({}, PICTURES.png, 'photo.jpg')
    expect((await refused(run(png).result)).message).toMatch(/does not match/i)
    const text = fileRequest({}, PICTURES.text, 'photo.jpg')
    expect((await refused(run(text).result)).message).toMatch(/not a (supported )?picture/i)
  })

  it.each(['jpg', 'png', 'webp', 'gif', 'avif', 'jpeg'])('refuses the name %j: a name with no dot is not a name with an extension', async (filename) => {
    const fake = fakeShopify()
    const bytes = filename === 'png' ? PICTURES.png : filename === 'webp' ? PICTURES.webp : filename === 'gif' ? PICTURES.gif : filename === 'avif' ? PICTURES.avif : PICTURES.jpeg
    expect((await refused(run(fileRequest({}, bytes, filename), fake).result)).message).toMatch(/file name/i)
    expect(fake.calls).toHaveLength(0)
  })

  it('says what a plain name is when the extension is not one that is allowed', async () => {
    const fake = fakeShopify()
    for (const filename of ['photo.bmp', 'photo.svg', 'photo.tiff']) {
      expect((await refused(run(fileRequest({}, PICTURES.jpeg, filename), fake).result)).message, filename).toMatch(/end in \.jpg/i)
    }
    expect(fake.calls).toHaveLength(0)
  })

  it('does not take another RIFF file or another ftyp file for a picture', async () => {
    const fake = fakeShopify()
    expect((await refused(run(fileRequest({}, PICTURES.wave, 'photo.webp'), fake).result)).message).toMatch(/not a (supported )?picture/i)
    expect((await refused(run(fileRequest({}, PICTURES.mp4, 'photo.avif'), fake).result)).message).toMatch(/not a (supported )?picture/i)
    expect(fake.calls).toHaveLength(0)
  })

  it.each(['photo.svg', 'photo.pdf', 'photo.exe', 'photo', 'photo.jpg.exe', 'photo.JPG.php', '.jpg'])(
    'refuses the file name %j',
    async (filename) => {
      const fake = fakeShopify()
      await refused(run(fileRequest({}, PICTURES.jpeg, filename), fake).result)
      expect(fake.calls).toHaveLength(0)
    },
  )

  it.each(['../photo.jpg', 'a/photo.jpg', 'a\\photo.jpg', 'my photo.jpg', 'photo.jpg ', 'ph\u0000oto.jpg', `${'a'.repeat(130)}.jpg`])(
    'refuses the file name %j: only plain letters, digits, dot, dash and underscore',
    async (filename) => {
      const fake = fakeShopify()
      await refused(run(fileRequest({}, PICTURES.jpeg, filename), fake).result)
      expect(fake.calls).toHaveLength(0)
    },
  )

  it('accepts an upper-case extension', async () => {
    await expect(run(fileRequest({}, PICTURES.jpeg, 'PHOTO.JPG')).result).resolves.toMatchObject({ url: CDN_URL })
  })

  it('refuses an empty file and a file over the size limit, before any request', async () => {
    const fake = fakeShopify()
    expect((await refused(run(fileRequest({}, new Uint8Array(0)), fake).result)).message).toMatch(/empty/i)
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    big.set(PICTURES.jpeg)
    expect((await refused(run(fileRequest({}, big), fake).result)).message).toMatch(/larger than 20 MB/i)
    expect(fake.calls).toHaveLength(0)
    const limit = new Uint8Array(MAX_FILE_BYTES)
    limit.set(PICTURES.jpeg)
    await expect(run(fileRequest({}, limit)).result).resolves.toMatchObject({ url: CDN_URL })
  })

  it('refuses a file that is not given as bytes', async () => {
    const request = fileRequest()
    ;(request.source as { bytes: unknown }).bytes = 'not bytes'
    await refused(run(request).result)
  })
})

describe('copying an address', () => {
  it('lets Shopify fetch the address: no staged upload and no bytes pass through here', async () => {
    const { fake, result } = run(addressRequest())
    const saved = await result
    expect(fake.calls.map((call) => call.operation)).toEqual(['create', 'node', 'node', 'node'])
    expect(fake.ofKind('create')[0].variables).toMatchObject({
      files: [{ originalSource: 'https://example.com/photos/sample.jpg', contentType: 'IMAGE' }],
    })
    expect(saved.url).toBe(CDN_URL)
  })

  it.each([
    ['plain http', 'http://example.com/a.jpg'],
    ['no scheme', 'example.com/a.jpg'],
    ['an IP address', 'https://203.0.113.9/a.jpg'],
    ['this computer', 'https://localhost/a.jpg'],
    ['a login part', 'https://user:pw@example.com/a.jpg'],
    ['a backslash', 'https://example.com\\@evil.test/a.jpg'],
    ['a WhatsApp link', 'https://wa.me/123'],
    ['our own shop', 'https://zeuskicks.com/a.jpg'],
    ['a space', 'https://example.com/a b.jpg'],
    ['a line break', 'https://example.com/a.jpg\nhttps://evil.test/b.jpg'],
    ['a file address', 'file:///etc/passwd'],
    ['a data address', 'data:image/png;base64,AAAA'],
    ['more than 2000 characters', `https://example.com/${'a'.repeat(2000)}.jpg`],
  ])('refuses %s, and makes no request', async (_label, url) => {
    const fake = fakeShopify()
    const error = await refused(run(addressRequest(url), fake).result)
    expect(fake.calls).toHaveLength(0)
    expect(error.message).not.toContain(url)
  })
})

describe('what must be kept with a photo', () => {
  it.each([
    ['alt text', { alt: '' }],
    ['alt text of only spaces', { alt: '   ' }],
    ['alt text over 512 characters', { alt: 'a'.repeat(513) }],
    ['a credit', { credit: '' }],
    ['a credit over 200 characters', { credit: 'c'.repeat(201) }],
    ['a source link', { sourceUrl: '' }],
    ['a source that is not a web link', { sourceUrl: 'javascript:alert(1)' }],
    ['a source on this computer', { sourceUrl: 'https://localhost/a' }],
    ['a brand that is not a plain handle', { brand: 'Sample Atelier' }],
  ] as [string, Partial<PhotoRequest>][])('refuses a photo with no %s', async (_label, over) => {
    const fake = fakeShopify()
    await refused(run(fileRequest(over), fake).result)
    expect(fake.calls).toHaveLength(0)
  })

  it('accepts alt text of exactly 512 characters and a credit of exactly 200', async () => {
    await expect(run(fileRequest({ alt: 'a'.repeat(512), credit: 'c'.repeat(200) })).result).resolves.toMatchObject({ url: CDN_URL })
  })

  it('accepts an address of exactly 2000 characters, and refuses one with a control character in it', async () => {
    const exact = `https://example.com/${'a'.repeat(2000 - 'https://example.com/'.length)}`
    expect(exact.length).toBe(2000)
    await expect(run(addressRequest(exact)).result).resolves.toMatchObject({ url: CDN_URL })
    await refused(run(addressRequest(`https://example.com/a${String.fromCharCode(0x7f)}.jpg`)).result)
    await refused(run(addressRequest(`https://example.com/a${String.fromCharCode(0x01)}.jpg`)).result)
  })

  it('tidies the white space around the alt text and the credit', async () => {
    const saved = await run(fileRequest({ alt: '  A  made-up\nwatch ', credit: ' Sample   Atelier ' })).result
    expect(saved.alt).toBe('A made-up watch')
    expect(saved.credit).toBe('Sample Atelier')
  })

  it('hands the link, alt text, credit and source to saveImage, and nothing else: no bytes, no file id, no token', async () => {
    const saveImage = vi.fn(async () => undefined)
    await run(fileRequest(), fakeShopify(), { saveImage }).result
    expect(saveImage).toHaveBeenCalledExactlyOnceWith({
      url: CDN_URL,
      alt: 'A made-up watch on a white table',
      credit: 'Sample Atelier',
      sourceUrl: 'https://example.com/photos/sample',
    })
  })

  it('says the link when the picture is in Shopify but could not be saved, so it is not lost, without the token', async () => {
    const saveImage = vi.fn(async () => {
      throw new Error(`database says no, token ${TOKEN}`)
    })
    let message = ''
    try {
      await run(fileRequest(), fakeShopify(), { saveImage }).result
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain(CDN_URL)
    expect(message).toMatch(/not saved/i)
    expect(message).not.toContain(TOKEN)
  })
})

describe('the link Shopify reports', () => {
  it.each([
    ['another site', 'https://evil.test/a.jpg'],
    ['plain http', 'http://cdn.shopify.com/s/files/1/0001/2345/6789/files/a.jpg'],
    ['a look-alike host', 'https://cdn.shopify.com.evil.test/s/files/1/0001/2345/6789/files/a.jpg'],
  ])('is refused when it points to %s', async (_label, imageUrl) => {
    const error = await run(fileRequest(), fakeShopify({ imageUrl })).result.catch((e: Error) => e)
    expect(error).toBeInstanceOf(ShopifyFilesError)
    expect((error as Error).message).toMatch(/cdn\.shopify\.com/)
    expect((error as Error).message).not.toContain('evil.test')
  })

  it('must lie inside the shop\'s own folder when the shop prefix is set', async () => {
    const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'
    const own = '/s/files/1/0001/2345/6789/'
    const bad = await run(fileRequest(), fakeShopify({ imageUrl: other }), { shopPrefix: own }).result.catch((e: Error) => e)
    expect(bad).toBeInstanceOf(ShopifyFilesError)
    await expect(run(fileRequest(), fakeShopify(), { shopPrefix: own }).result).resolves.toMatchObject({ url: CDN_URL })
  })
})

describe('a dry run', () => {
  it('describes what would be done and makes no request', () => {
    expect(planUpload(fileRequest(), DRY)).toEqual({
      mode: 'dev',
      shop: SHOP,
      brand: 'sample-atelier',
      action: 'upload-file',
      filename: 'photo.jpg',
      mimeType: 'image/jpeg',
      bytes: PICTURES.jpeg.length,
      address: null,
      alt: 'A made-up watch on a white table',
      credit: 'Sample Atelier',
      sourceUrl: 'https://example.com/photos/sample',
    })
    expect(planUpload(addressRequest(), DRY)).toMatchObject({
      action: 'copy-address',
      filename: null,
      mimeType: null,
      bytes: null,
      address: 'https://example.com/photos/sample.jpg',
    })
  })

  it('judges the picture exactly as an upload would', async () => {
    await refused(() => planUpload(fileRequest({}, PICTURES.text), DRY))
    await refused(() => planUpload(addressRequest('http://example.com/a.jpg'), DRY))
    await refused(() => planUpload(fileRequest({ credit: '' }), DRY))
  })

  it('is never uploaded: uploadPhoto refuses a target that is not applied, and makes no request', async () => {
    const fake = fakeShopify()
    const error = await refused(uploadPhoto(fileRequest(), DRY, { fetch: fake.fetch }))
    expect(error.message).toMatch(/dry run|--apply/i)
    expect(fake.calls).toHaveLength(0)
    const noToken: WriteTarget = { mode: 'dev', shop: SHOP, token: null, apply: true }
    await refused(uploadPhoto(fileRequest(), noToken, { fetch: fake.fetch }))
    expect(fake.calls).toHaveLength(0)
  })
})

describe('the token', () => {
  it('appears in no result, no error and no request body, whatever goes wrong', async () => {
    const failures = [
      fakeShopify({ graphqlStatus: 401 }),
      fakeShopify({ graphqlErrors: [{ message: `bad token ${TOKEN}` }] }),
      fakeShopify({ rejectWith: new Error(`header ${TOKEN}`) }),
      fakeShopify({ polls: ['FAILED'], fileErrors: [{ code: 'X', message: `echo ${TOKEN}` }] }),
      fakeShopify({ userErrors: { create: [{ field: ['files'], message: `echo ${TOKEN}` }] } }),
    ]
    for (const fake of failures) {
      const error = await run(fileRequest(), fake).result.catch((e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect(String((error as Error).message)).not.toContain(TOKEN)
      for (const call of fake.calls) expect(String(call.init.body instanceof FormData ? '' : call.init.body)).not.toContain(TOKEN)
    }
    const saved = await run(fileRequest()).result
    expect(JSON.stringify(saved)).not.toContain(TOKEN)
  })

  it('goes only to the Admin API of the shop, never to the staged target or an address being copied', async () => {
    for (const request of [fileRequest(), addressRequest()]) {
      const fake = fakeShopify()
      await run(request, fake).result
      for (const call of fake.calls) {
        const sentToken = Object.values(call.init.headers).some((value) => value.includes(TOKEN))
        expect(sentToken, `${call.operation} to ${call.url}`).toBe(call.operation !== 'target')
        if (sentToken) expect(call.url).toMatch(new RegExp(`^https://${SHOP.replace(/\./g, '\\.')}/admin/api/`))
      }
    }
  })
})

describe('waiting for Shopify', () => {
  it('waits between asks and gives up after the attempts allowed, with a message that says so', async () => {
    const fake = fakeShopify({ polls: ['PROCESSING'] })
    const { result, sleeper } = run(fileRequest(), fake, { pollAttempts: 3, pollDelayMs: 25 })
    await expect(result).rejects.toThrow(/not ready/i)
    expect(sleeper.waits).toEqual([25, 25])
    expect(fake.ofKind('node')).toHaveLength(3)
  })
})
