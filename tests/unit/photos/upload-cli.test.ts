// A-2.6: the command a person runs: pnpm tsx src/server/photos/upload-photo.ts (the file or address, the brand, the
// alt text, the credit and the source). It is a dry run unless --apply is given, and --live works only for a brand on
// the allow-list. These tests run it on a pretend Shopify with made-up settings: nothing is read from .env and nothing
// is sent anywhere.
import { describe, expect, it } from 'vitest'

import { runUploadPhoto, USAGE, type UploadCliDeps } from '@/server/photos/upload-photo'

import { CDN_URL, PICTURES, SHOP, TOKEN, fakeShopify, fakeSleep } from './fake-shopify'

const LIVE_SHOP = 'zi-live-shop.myshopify.com'
const LIVE_TOKEN = 'shpat_made_up_live_token_1111111111'
const ENV = {
  SHOPIFY_DEV_SHOP: SHOP,
  SHOPIFY_DEV_WRITE_TOKEN: TOKEN,
  SHOPIFY_SHOP: LIVE_SHOP,
  SHOPIFY_LIVE_WRITE_TOKEN: LIVE_TOKEN,
}
const BASE = [
  '--brand',
  'sample-atelier',
  '--file',
  'photos/photo.jpg',
  '--alt',
  'A made-up watch',
  '--credit',
  'Sample Atelier',
  '--source',
  'https://example.com/photos/sample',
]

function harness(over: Partial<UploadCliDeps> = {}, fake = fakeShopify()) {
  const out: string[] = []
  const err: string[] = []
  const read: string[] = []
  const deps: UploadCliDeps = {
    env: ENV,
    fetch: fake.fetch,
    sleep: fakeSleep().sleep,
    readFile: async (path) => {
      read.push(path)
      return PICTURES.jpeg
    },
    log: (line) => void out.push(line),
    fail: (line) => void err.push(line),
    allowList: [],
    ...over,
  }
  const text = () => [...out, ...err].join('\n')
  return { deps, fake, out, err, read, text }
}

describe('the arguments', () => {
  it('asks for everything it needs, in plain words, and exits with 2', async () => {
    for (const argv of [[], ['--brand', 'sample-atelier'], BASE.filter((_, i) => i < 4)]) {
      const h = harness()
      expect(await runUploadPhoto(argv, h.deps)).toBe(2)
      expect(h.err.join('\n')).toMatch(/--(brand|file|address|alt|credit|source)/)
      expect(h.fake.calls).toHaveLength(0)
    }
  })

  it('prints the usage for --help and exits with 0', async () => {
    const h = harness()
    expect(await runUploadPhoto(['--help'], h.deps)).toBe(0)
    expect(h.out.join('\n')).toBe(USAGE)
    expect(USAGE).toMatch(/--apply/)
    expect(USAGE).toMatch(/--live/)
  })

  it('refuses a flag it does not know, a flag with no value, and a stray word', async () => {
    for (const extra of [['--force'], ['--apply=yes'], ['stray'], ['--credit']]) {
      const argv = extra[0] === '--credit' ? BASE.slice(0, -1).concat(['--credit']) : [...BASE, ...extra]
      const h = harness()
      expect(await runUploadPhoto(argv, h.deps), extra.join(' ')).toBe(2)
      expect(h.fake.calls).toHaveLength(0)
    }
  })

  it('refuses both --file and --address, or neither', async () => {
    const both = harness()
    expect(await runUploadPhoto([...BASE, '--address', 'https://example.com/a.jpg'], both.deps)).toBe(2)
    expect(both.err.join('\n')).toMatch(/only one of --file and --address/i)
    const neither = harness()
    expect(await runUploadPhoto(BASE.filter((_, i) => i !== 2 && i !== 3), neither.deps)).toBe(2)
  })
})

describe('a dry run (no --apply)', () => {
  it('prints what would happen, says nothing was uploaded, and makes no request', async () => {
    const h = harness()
    expect(await runUploadPhoto(BASE, h.deps)).toBe(0)
    const text = h.text()
    expect(text).toMatch(/DRY RUN/)
    expect(text).toMatch(/nothing was uploaded/i)
    expect(text).toContain(SHOP)
    expect(text).toContain('sample-atelier')
    expect(text).toContain('photo.jpg')
    expect(text).toContain('A made-up watch')
    expect(text).toContain('Sample Atelier')
    expect(text).toContain('--apply')
    expect(h.fake.calls).toHaveLength(0)
    expect(text).not.toContain(TOKEN)
  })

  it('works without any write token set, since it makes no request', async () => {
    const { SHOPIFY_DEV_WRITE_TOKEN: _token, ...noToken } = ENV
    const h = harness({ env: noToken })
    expect(await runUploadPhoto(BASE, h.deps)).toBe(0)
  })

  it('judges the picture: a file that is no picture stops it, still without a request', async () => {
    const h = harness({ readFile: async () => PICTURES.text })
    expect(await runUploadPhoto(BASE, h.deps)).toBe(1)
    expect(h.err.join('\n')).toMatch(/not a (supported )?picture/i)
    expect(h.fake.calls).toHaveLength(0)
  })

  it('describes a copy from an address', async () => {
    const h = harness()
    const argv = [...BASE.slice(0, 2), '--address', 'https://example.com/a.jpg', ...BASE.slice(4)]
    expect(await runUploadPhoto(argv, h.deps)).toBe(0)
    expect(h.text()).toContain('https://example.com/a.jpg')
    expect(h.read).toEqual([])
  })
})

describe('--apply on the dev store', () => {
  it('uploads, prints the record as JSON for the photos table, and never prints the token', async () => {
    const h = harness()
    expect(await runUploadPhoto([...BASE, '--apply'], h.deps)).toBe(0)
    const json = h.out.find((line) => line.trim().startsWith('{')) as string
    expect(JSON.parse(json)).toEqual({
      url: CDN_URL,
      alt: 'A made-up watch',
      credit: 'Sample Atelier',
      sourceUrl: 'https://example.com/photos/sample',
    })
    expect(h.text()).toContain(SHOP)
    expect(h.text()).not.toContain(TOKEN)
    expect(h.text()).not.toContain(LIVE_TOKEN)
    expect(h.fake.calls.length).toBeGreaterThan(0)
    for (const call of h.fake.calls) expect(call.url).not.toContain(LIVE_SHOP)
  })

  it('reads the named file, and only that one', async () => {
    const h = harness()
    await runUploadPhoto([...BASE, '--apply'], h.deps)
    expect(h.read).toEqual(['photos/photo.jpg'])
  })

  it('stops, without a request, when the write token is not set', async () => {
    const { SHOPIFY_DEV_WRITE_TOKEN: _token, ...noToken } = ENV
    const h = harness({ env: noToken })
    expect(await runUploadPhoto([...BASE, '--apply'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toMatch(/token/i)
    expect(h.fake.calls).toHaveLength(0)
  })

  it('says a file it cannot read, in a line, without a stack trace', async () => {
    const h = harness({
      readFile: async () => {
        throw new Error('ENOENT: no such file')
      },
    })
    expect(await runUploadPhoto([...BASE, '--apply'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toMatch(/could not read the file/i)
    expect(h.err.join('\n')).not.toMatch(/\n\s+at /)
    expect(h.fake.calls).toHaveLength(0)
  })

  it('reports a Shopify failure in a line, with no token and no stack trace, and exits with 1', async () => {
    const h = harness({}, fakeShopify({ graphqlErrors: [{ message: `denied ${TOKEN}` }] }))
    expect(await runUploadPhoto([...BASE, '--apply'], h.deps)).toBe(1)
    expect(h.text()).not.toContain(TOKEN)
    expect(h.text()).not.toMatch(/\n\s+at /)
  })
})

describe('--live', () => {
  it('is refused for a brand that is not on the allow-list, in a dry run too, with no request', async () => {
    for (const apply of [[], ['--apply']]) {
      const h = harness()
      expect(await runUploadPhoto([...BASE, '--live', ...apply], h.deps)).toBe(1)
      expect(h.err.join('\n')).toMatch(/allow-list/i)
      expect(h.fake.calls).toHaveLength(0)
    }
  })

  it('is refused for a wildcard on the list', async () => {
    const h = harness({ allowList: ['*'] })
    expect(await runUploadPhoto([...BASE, '--live', '--apply'], h.deps)).toBe(1)
    expect(h.fake.calls).toHaveLength(0)
  })

  it('is a dry run without --apply, and says it is the live store', async () => {
    const h = harness({ allowList: ['sample-atelier'] })
    expect(await runUploadPhoto([...BASE, '--live'], h.deps)).toBe(0)
    expect(h.text()).toMatch(/LIVE/)
    expect(h.text()).toContain(LIVE_SHOP)
    expect(h.fake.calls).toHaveLength(0)
  })

  it('writes to the live store with the live token only for a listed brand with --apply', async () => {
    const h = harness({ allowList: ['sample-atelier'] })
    expect(await runUploadPhoto([...BASE, '--live', '--apply'], h.deps)).toBe(0)
    expect(h.fake.calls[0].url).toContain(LIVE_SHOP)
    expect(h.fake.calls[0].init.headers['X-Shopify-Access-Token']).toBe(LIVE_TOKEN)
    expect(h.text()).not.toContain(LIVE_TOKEN)
    expect(h.text()).not.toContain(TOKEN)
  })

  it('uses the allow-list in the repository when none is passed in, which is empty', async () => {
    const { allowList: _list, ...noList } = harness().deps
    const h = harness({})
    expect(await runUploadPhoto([...BASE, '--live', '--apply'], { ...noList, fetch: h.fake.fetch }).catch(() => 1)).toBe(1)
    expect(h.fake.calls).toHaveLength(0)
  })
})

describe('the shop link prefix', () => {
  it('is read from ZI_SHOP_FILES_PREFIX when none is passed in', async () => {
    const other = harness({ env: { ...ENV, ZI_SHOP_FILES_PREFIX: '/s/files/1/0001/2345/9999/' } })
    expect(await runUploadPhoto([...BASE, '--apply'], other.deps)).toBe(1)
    const own = harness({ env: { ...ENV, ZI_SHOP_FILES_PREFIX: '/s/files/1/0001/2345/6789/' } })
    expect(await runUploadPhoto([...BASE, '--apply'], own.deps)).toBe(0)
    const broken = harness({ env: { ...ENV, ZI_SHOP_FILES_PREFIX: 'nonsense' } })
    expect(await runUploadPhoto([...BASE, '--apply'], broken.deps)).toBe(1)
    expect(broken.err.join('\n')).toContain('ZI_SHOP_FILES_PREFIX')
  })

  it('is applied to the link Shopify reports', async () => {
    const h = harness({ shopPrefix: '/s/files/1/0001/2345/9999/' })
    expect(await runUploadPhoto([...BASE, '--apply'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toMatch(/cdn\.shopify\.com/)
  })
})
