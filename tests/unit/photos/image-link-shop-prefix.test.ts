// A-2.6: the photo-link rule, tightened. Without a shop prefix the rule accepts any file on cdn.shopify.com, which
// includes another shop's files. With the shop's prefix (ZI_SHOP_FILES_PREFIX, for example /s/files/1/0001/2345/6789/)
// a link must lie inside that shop's own folder, so another shop's address is refused before any request is made.
//
// The Python twin (importers/zi_importers/common/links.py, A-1.6) takes the same step; both read the 'shopCases' and
// 'shopPrefixes' examples in tests/vectors/image-link.json.
import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { imageLinkProblem, isValidShopPrefix } from '@/domain/rules/image-link'
import { makeCheckImageLink, readShopFilesPrefix, type HeadAnswer } from '@/hooks/check-image-link'

const PREFIX = '/s/files/1/0001/2345/6789/'
const OWN = `https://cdn.shopify.com${PREFIX}files/a.jpg?v=1700000000`
const check = (url: unknown, prefix: string | undefined = PREFIX) => imageLinkProblem(url, 200, 'image/jpeg', prefix)

describe('isValidShopPrefix', () => {
  it.each(['/s/files/1/0001/2345/6789/', '/s/files/1/1234/5678/', '/s/files/1/0001/2345/6789/9999/'])(
    'accepts %s',
    (value) => expect(isValidShopPrefix(value)).toBe(true),
  )

  it.each([
    ['nothing', ''],
    ['not text', 42],
    ['a missing value', undefined],
    ['a whole shop family (too short to name one shop)', '/s/files/1/0001/'],
    ['no trailing slash', '/s/files/1/0001/2345/6789'],
    ['no leading slash', 's/files/1/0001/2345/6789/'],
    ['a dot segment', '/s/files/1/0001/../6789/'],
    ['letters in the numbers', '/s/files/1/0001/2345/abcd/'],
    ['capital letters', '/S/Files/1/0001/2345/6789/'],
    ['a space', '/s/files/1/0001/2345/6789 /'],
    ['a host in front', 'cdn.shopify.com/s/files/1/0001/2345/6789/'],
    ['a query', '/s/files/1/0001/2345/6789/?x=1'],
    ['a double slash', '/s/files/1//0001/2345/6789/'],
  ])('refuses %s', (_label, value) => expect(isValidShopPrefix(value)).toBe(false))
})

describe('imageLinkProblem with a shop prefix', () => {
  it('accepts a file inside the shop folder', () => {
    expect(check(OWN)).toBeUndefined()
    expect(check(`https://CDN.Shopify.com${PREFIX}files/a.jpg`)).toBeUndefined()
  })

  it('still accepts any shop when no prefix is set (today\'s rule)', () => {
    // Called directly: the helper above would put its own default prefix in place of an explicit undefined.
    expect(imageLinkProblem('https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg', 200, 'image/jpeg', undefined)).toBeUndefined()
    expect(imageLinkProblem('https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg', 200, 'image/jpeg')).toBeUndefined()
  })

  it.each([
    ['another shop', 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'],
    ['a shop whose number starts the same', 'https://cdn.shopify.com/s/files/1/0001/2345/67890/files/a.jpg'],
    ['a shorter family folder', 'https://cdn.shopify.com/s/files/1/0001/2345/files/a.jpg'],
    ['the root', 'https://cdn.shopify.com/'],
    ['no path at all', 'https://cdn.shopify.com'],
    ['the shop folder with no file in it', `https://cdn.shopify.com${PREFIX}`],
    ['the shop folder with only a query', `https://cdn.shopify.com${PREFIX}?v=1`],
    ['the shop folder with only a hash', `https://cdn.shopify.com${PREFIX}#a`],
    ['the prefix only in the query', `https://cdn.shopify.com/other.jpg?x=${PREFIX}files/a.jpg`],
    ['the prefix only after a hash', `https://cdn.shopify.com/other.jpg#${PREFIX}files/a.jpg`],
    ['a dot-dot out of the folder', `https://cdn.shopify.com${PREFIX}../9999/files/a.jpg`],
    ['an encoded dot-dot out of the folder', `https://cdn.shopify.com${PREFIX}%2e%2e/9999/files/a.jpg`],
    ['an upper-case encoded dot-dot', `https://cdn.shopify.com${PREFIX}%2E%2E/9999/files/a.jpg`],
    ['a single dot segment', `https://cdn.shopify.com${PREFIX}./files/a.jpg`],
    ['an encoded slash', `https://cdn.shopify.com${PREFIX}files%2F..%2F..%2F9999/a.jpg`],
    ['an encoded backslash', `https://cdn.shopify.com${PREFIX}files%5Ca.jpg`],
    ['a dot-dot at the very end', `https://cdn.shopify.com${PREFIX}files/..`],
  ])('refuses %s', (_label, url) => {
    expect(check(url)).toBeTruthy()
  })

  it('looks only at the path: a query or a hash may hold dots, slashes and codes', () => {
    const file = `https://cdn.shopify.com${PREFIX}files/a.jpg`
    for (const tail of ['?next=/../x', '?p=%2e%2e%2f', '?back=%5c', '#/../', '#a%2fb', '?a=/./b#/..']) {
      expect(check(`${file}${tail}`), tail).toBeUndefined()
    }
  })

  it('refuses a prefix that is not a prefix, instead of accepting every link', () => {
    for (const bad of ['', '/', '/s/files/', 'cdn.shopify.com', '/s/files/1/0001/2345/6789']) {
      expect(check(OWN, bad), `prefix ${JSON.stringify(bad)}`).toBeTruthy()
    }
  })

  it('judges the address before Shopify\'s answer, and never repeats the link or the prefix', () => {
    const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/secret-name.jpg'
    const problem = imageLinkProblem(other, 404, 'text/html', PREFIX) as string
    expect(problem).toMatch(/shop/i)
    expect(problem).not.toContain('secret-name')
    expect(problem).not.toContain('9999')
    expect(problem).not.toContain('6789')
    // The status and the type are still judged for a link that is inside the folder.
    expect(imageLinkProblem(OWN, 404, 'image/jpeg', PREFIX)).toMatch(/200/)
    expect(imageLinkProblem(OWN, 200, 'text/html', PREFIX)).toMatch(/image/)
  })
})

describe('readShopFilesPrefix (ZI_SHOP_FILES_PREFIX)', () => {
  it('is nothing when unset or empty', () => {
    expect(readShopFilesPrefix({})).toBeUndefined()
    expect(readShopFilesPrefix({ ZI_SHOP_FILES_PREFIX: '' })).toBeUndefined()
  })

  it('returns a valid prefix', () => {
    expect(readShopFilesPrefix({ ZI_SHOP_FILES_PREFIX: PREFIX })).toBe(PREFIX)
  })

  it('stops with a clear message for a prefix that is not valid, without repeating it', () => {
    const bad = '/s/files/1/0001/2345/secret'
    let message = ''
    try {
      readShopFilesPrefix({ ZI_SHOP_FILES_PREFIX: bad })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('ZI_SHOP_FILES_PREFIX')
    expect(message).not.toContain('secret')
  })
})

describe('the save hook with a shop prefix', () => {
  type HookArgs = { data: Record<string, unknown>; originalDoc?: Record<string, unknown>; operation: 'create' | 'update' }
  const run = (hook: ReturnType<typeof makeCheckImageLink>, args: HookArgs) => Promise.resolve(hook(args as never))
  const ok = async (): Promise<HeadAnswer> => ({ status: 200, contentType: 'image/jpeg' })

  it('saves a link inside the shop folder', async () => {
    const head = vi.fn(ok)
    const data = { url: OWN }
    await expect(run(makeCheckImageLink(head, () => PREFIX), { data, operation: 'create' })).resolves.toBe(data)
    expect(head).toHaveBeenCalledExactlyOnceWith(OWN)
  })

  it('refuses another shop\'s link and makes no request at all', async () => {
    const head = vi.fn(ok)
    const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'
    await expect(run(makeCheckImageLink(head, () => PREFIX), { data: { url: other }, operation: 'create' })).rejects.toThrow(
      /shop/i,
    )
    expect(head).not.toHaveBeenCalled()
  })

  it('reads the setting each time, so a changed setting applies to the next save', async () => {
    const head = vi.fn(ok)
    let prefix: string | undefined = undefined
    const hook = makeCheckImageLink(head, () => prefix)
    const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'
    await expect(run(hook, { data: { url: other }, operation: 'create' })).resolves.toBeTruthy()
    prefix = PREFIX
    await expect(run(hook, { data: { url: other }, operation: 'create' })).rejects.toThrow()
  })

  it('reads ZI_SHOP_FILES_PREFIX when no reader is passed in', async () => {
    vi.stubEnv('ZI_SHOP_FILES_PREFIX', PREFIX)
    try {
      const head = vi.fn(ok)
      const hook = makeCheckImageLink(head)
      const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'
      await expect(run(hook, { data: { url: other }, operation: 'create' })).rejects.toThrow(/shop/i)
      expect(head).not.toHaveBeenCalled()
      await expect(run(hook, { data: { url: OWN }, operation: 'create' })).resolves.toBeTruthy()
      expect(head).toHaveBeenCalledExactlyOnceWith(OWN)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('does not even read the setting when there is no new link to judge', async () => {
    const head = vi.fn(ok)
    const getPrefix = vi.fn(() => PREFIX)
    const hook = makeCheckImageLink(head, getPrefix)
    await run(hook, { data: { credit: 'only the credit changed' }, operation: 'update' })
    await run(hook, { data: { url: OWN }, originalDoc: { url: OWN }, operation: 'update' })
    expect(getPrefix).not.toHaveBeenCalled()
  })

  it('does not ask again about a link that has not changed, whatever the setting says', async () => {
    const head = vi.fn(ok)
    const other = 'https://cdn.shopify.com/s/files/1/0001/2345/9999/files/a.jpg'
    const data = { url: other }
    await expect(
      run(makeCheckImageLink(head, () => PREFIX), { data, originalDoc: { url: other }, operation: 'update' }),
    ).resolves.toBe(data)
    expect(head).not.toHaveBeenCalled()
  })
})

// Contract C6: the shop-folder examples are read by the Python test as well (importers/tests/test_links.py).
describe('the shared shop-folder examples (contract C6)', () => {
  const vectors = JSON.parse(readFileSync(new URL('../../vectors/image-link.json', import.meta.url), 'utf8')) as {
    shopCases: { url: string; shopPrefix: string | null; usable: boolean; why: string }[]
    shopPrefixes: { value: string; valid: boolean }[]
  }

  it('holds both answers for links and for settings', () => {
    expect(new Set(vectors.shopCases.map((c) => c.usable))).toEqual(new Set([true, false]))
    expect(new Set(vectors.shopPrefixes.map((c) => c.valid))).toEqual(new Set([true, false]))
  })

  it.each(vectors.shopCases)('$why', ({ url, shopPrefix, usable }) => {
    expect(imageLinkProblem(url, 200, 'image/jpeg', shopPrefix ?? undefined) === undefined).toBe(usable)
  })

  it.each(vectors.shopPrefixes)('the setting $value', ({ value, valid }) => {
    expect(isValidShopPrefix(value)).toBe(valid)
  })
})
