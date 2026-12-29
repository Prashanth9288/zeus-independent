// A-5.4: the command that copies a brand's listed photos into Shopify Files. It runs here on a pretend Shopify with
// made-up photos and settings: nothing is read from disk or from .env, and nothing is sent anywhere.
import { describe, expect, it } from 'vitest'

import { runCopyPhotos, type CopyPhotosDeps } from '@/server/photos/copy-photos'

import { CDN_URL, SHOP, TOKEN, fakeShopify, fakeSleep } from './fake-shopify'

const ENV = { SHOPIFY_DEV_SHOP: SHOP, SHOPIFY_DEV_WRITE_TOKEN: TOKEN, SHOPIFY_SHOP: 'made-up-live.myshopify.com' }
const LIST = 'data/photos/sample-atelier.jsonl'
const COPIED = 'data/photos/sample-atelier.copied.jsonl'
const photo = (n: number, permission = 'cleared') => ({
  handle: 'sample-atelier-sa-1',
  url: `https://img.example.com/${n}.jpg`,
  alt: 'Sample One, reference SA-1',
  credit: 'Sample Atelier',
  pageUrl: 'https://example.com/watches/one',
  permission,
  position: n,
})
const jsonl = (...lines: unknown[]) => lines.map((line) => JSON.stringify(line)).join('\n') + '\n'

function harness(files: Record<string, string>, over: Partial<CopyPhotosDeps> = {}, fake = fakeShopify()) {
  const out: string[] = []
  const deps: CopyPhotosDeps = {
    env: ENV,
    fetch: fake.fetch,
    sleep: fakeSleep().sleep,
    readText: async (path) => files[path] ?? null,
    appendLine: async (path, line) => {
      files[path] = `${files[path] ?? ''}${line}\n`
    },
    log: (line) => void out.push(line),
    fail: (line) => void out.push(line),
    allowList: [],
    ...over,
  }
  const uploads = () => fake.calls.filter((call) => call.operation === 'create').length
  const copied = () => (files[COPIED] ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)
  return { deps, fake, files, uploads, copied, text: () => out.join('\n') }
}
const run = (h: ReturnType<typeof harness>, ...more: string[]) => runCopyPhotos(['--brand', 'sample-atelier', ...more], h.deps)

describe('a dry run', () => {
  it('says what it would copy and sends nothing', async () => {
    const h = harness({ [LIST]: jsonl(photo(0), photo(1, 'not_cleared')) })
    expect(await run(h)).toBe(0)
    expect(h.fake.calls).toHaveLength(0)
    expect(h.text()).toMatch(/DRY RUN/)
    expect(h.text()).toContain('https://img.example.com/0.jpg')
    expect(h.text()).toMatch(/would copy 1/)
    expect(h.copied()).toEqual([])
  })
})

describe('--apply', () => {
  it('copies the permitted photos and records the Shopify link with the credit and the source', async () => {
    const h = harness({ [LIST]: jsonl(photo(0), photo(1, 'public_credited'), photo(2, 'not_cleared'), photo(3, 'removed_on_request')) })
    expect(await run(h, '--apply')).toBe(0)
    expect(h.uploads()).toBe(2)
    expect(h.copied()[0]).toMatchObject({
      handle: 'sample-atelier-sa-1',
      url: CDN_URL,
      alt: 'Sample One, reference SA-1',
      credit: 'Sample Atelier',
      sourceUrl: 'https://img.example.com/0.jpg',
      pageUrl: 'https://example.com/watches/one',
      permission: 'cleared',
      position: 0,
      shop: SHOP,
    })
    expect(h.text()).toMatch(/copied 2/)
    expect(h.text()).toMatch(/not permitted 2/)
    expect(h.text()).not.toContain(TOKEN)
  })

  it('does not copy the same photo a second time', async () => {
    const h = harness({ [LIST]: jsonl(photo(0)) })
    await run(h, '--apply')
    expect(await run(h, '--apply')).toBe(0)
    expect(h.uploads()).toBe(1)
    expect(h.text()).toMatch(/already copied 1/)
  })

  it('takes at most --limit photos in one run', async () => {
    const h = harness({ [LIST]: jsonl(photo(0), photo(1), photo(2)) })
    await run(h, '--apply', '--limit', '2')
    expect(h.uploads()).toBe(2)
  })

  it('stops after three failures in a row', async () => {
    const h = harness({ [LIST]: jsonl(photo(0), photo(1), photo(2), photo(3), photo(4)) }, {}, fakeShopify({ graphqlStatus: 500 }))
    expect(await run(h, '--apply')).toBe(1)
    expect(h.text()).toMatch(/failed 3/)
    expect(h.copied()).toEqual([])
  })

  // Issue 142, point F1: a store that is slow for everything must not turn the whole list into "look up by hand".
  it('stops after three pictures in a row that Shopify does not finish', async () => {
    const h = harness({ [LIST]: jsonl(photo(0), photo(1), photo(2), photo(3), photo(4)) }, {}, fakeShopify({ polls: ['PROCESSING'] }))
    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(3)
    expect(h.text()).toMatch(/Stopped after three failures in a row/)
  })

  it('leaves out a line whose picture address is not a public https one', async () => {
    const h = harness({ [LIST]: jsonl({ ...photo(0), url: 'http://img.example.com/0.jpg' }, photo(1)) })
    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(1)
  })
})

// Issue 95, point 16: two versions of a watch often show the same picture.
describe('a photo that two watches share', () => {
  const two = () => [photo(0), { ...photo(0), handle: 'sample-atelier-sa-2', alt: 'Sample Two', position: 3 }]

  it('is uploaded once and recorded for both, in one run or in two', async () => {
    const h = harness({ [LIST]: jsonl(...two()) })
    expect(await run(h, '--apply')).toBe(0)
    const later = harness({ [LIST]: jsonl(two()[0]) })
    await run(later, '--apply')
    later.files[LIST] = jsonl(...two())
    expect(await run(later, '--apply')).toBe(0)
    for (const done of [h, later]) {
      expect(done.uploads()).toBe(1)
      const [first, second] = done.copied()
      expect(done.copied()).toHaveLength(2)
      expect(second).toMatchObject({ handle: 'sample-atelier-sa-2', alt: 'Sample Two', position: 3, url: first.url, fileId: first.fileId, shop: SHOP })
    }
    expect(await run(h, '--apply')).toBe(0)
    expect(h.copied()).toHaveLength(2)
  })

  it('is not taken from a copy in another store', async () => {
    const h = harness({ [LIST]: jsonl(two()[1]), [COPIED]: jsonl({ ...photo(0), sourceUrl: photo(0).url, url: CDN_URL, shop: 'other.myshopify.com' }) })
    await run(h, '--apply')
    expect(h.uploads()).toBe(1)
  })

  it('is not uploaded for the second watch when the first got no clear answer', async () => {
    const fake = fakeShopify()
    const fetch: CopyPhotosDeps['fetch'] = async (url, init) => {
      const answer = await fake.fetch(url, init)
      if (fake.calls.at(-1)?.operation === 'create') throw new Error('the made-up answer never came')
      return answer
    }
    const h = harness({ [LIST]: jsonl(...two()) }, { fetch }, fake)
    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(1)
  })
})

// Issue 95, point 17: the broken photos come first on every run, so the later ones never had their turn.
describe('photos that Shopify cannot take', () => {
  it('are skipped, and every later photo is still copied', async () => {
    for (const [refusal, broken] of [
      ['cannot process', (n: number) => photo(n)],
      ['refuses at once', (n: number) => photo(n)],
      ['bad address', (n: number) => ({ ...photo(n), url: `http://img.example.com/${n}.jpg` })],
    ] as const) {
      const fake = fakeShopify({ polls: ['READY'] })
      let current = ''
      const isBroken = () => /\/[0-3]\.jpg$/.test(current)
      const fetch: CopyPhotosDeps['fetch'] = async (url, init) => {
        const answer = await fake.fetch(url, init)
        const call = fake.calls.at(-1)
        if (call?.operation === 'create') current = (call.variables?.files as { originalSource: string }[])[0].originalSource
        const say = (data: unknown) => ({ status: 200, text: async () => JSON.stringify({ data }) })
        if (refusal === 'refuses at once' && call?.operation === 'create' && isBroken()) {
          return say({ fileCreate: { files: null, userErrors: [{ field: ['files'], message: 'made-up refusal' }] } })
        }
        if (refusal === 'cannot process' && call?.operation === 'node' && isBroken()) {
          return say({ node: { id: 'gid://shopify/MediaImage/1001', fileStatus: 'FAILED', image: null, fileErrors: [] } })
        }
        return answer
      }
      const h = harness({ [LIST]: jsonl(...[0, 1, 2, 3].map(broken), photo(4), photo(5)) }, { fetch }, fake)
      expect(await run(h, '--apply'), refusal).toBe(1)
      expect(h.copied().map((line) => line.sourceUrl), refusal).toEqual([photo(4).url, photo(5).url])
      expect(h.text()).toMatch(/failed 4/)
    }
  })
})

// Issue 95, point 2: Shopify can make a file whose answer never arrives. A second copy would put the picture online twice.
describe('a copy that may or may not have been made', () => {
  const lostAnswer = () => {
    const fake = fakeShopify()
    let lost = false
    const fetch: CopyPhotosDeps['fetch'] = async (url, init) => {
      const answer = await fake.fetch(url, init)
      if (lost || fake.calls.at(-1)?.operation !== 'create') return answer
      lost = true
      throw new Error('the made-up answer never came')
    }
    return harness({ [LIST]: jsonl(photo(0), photo(1)) }, { fetch }, fake)
  }

  it('is not made again by the next run, which says that a person must look', async () => {
    const h = lostAnswer()
    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(2)
    expect(h.copied().map((line) => line.sourceUrl)).toEqual(['https://img.example.com/1.jpg'])

    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(2)
    expect(h.text()).toMatch(/0\.jpg.*may already be in Shopify Files/)
  })

  it('is not made again when Shopify made the file and then refused to say how it was doing', async () => {
    const fake = fakeShopify()
    const fetch: CopyPhotosDeps['fetch'] = async (url, init) => {
      const answer = await fake.fetch(url, init)
      return fake.calls.at(-1)?.operation === 'node' ? { status: 429, text: async () => '' } : answer
    }
    const h = harness({ [LIST]: jsonl(photo(0)) }, { fetch }, fake)
    expect(await run(h, '--apply')).toBe(1)
    expect(await run(h, '--apply')).toBe(1)
    expect(h.uploads()).toBe(1)
  })

  it('is made by the next run when Shopify plainly refused it, so a wrong token leaves nothing to look up', async () => {
    for (const refusing of [
      { graphqlStatus: 403 },
      { graphqlStatus: 429 },
      { userErrors: { create: [{ field: ['files'], message: 'made-up refusal' }] } },
      { polls: ['FAILED'] },
    ]) {
      const files = { [LIST]: jsonl(photo(0)) }
      expect(await run(harness(files, {}, fakeShopify(refusing)), '--apply')).toBe(1)
      const next = harness(files)
      expect(await run(next, '--apply'), JSON.stringify(refusing)).toBe(0)
      expect(next.uploads()).toBe(1)
    }
  })

  it('is never started when a record file cannot be written', async () => {
    for (const locked of [/\.copied\.jsonl$/, /\.started\.jsonl$/]) {
      const h = harness({ [LIST]: jsonl(photo(0)) })
      const write = h.deps.appendLine
      h.deps.appendLine = async (path, line) => {
        if (locked.test(path)) throw new Error('the made-up file is locked')
        await write(path, line)
      }
      expect(await run(h, '--apply')).toBe(1)
      expect(h.uploads(), String(locked)).toBe(0)
    }
  })
})

describe('the list file', () => {
  it('is refused when it is missing or a line is not a photo', async () => {
    for (const files of [{}, { [LIST]: 'not json\n' }, { [LIST]: jsonl({ handle: 'x' }) }]) {
      const h = harness(files as Record<string, string>)
      expect(await run(h, '--apply')).toBe(1)
      expect(h.fake.calls).toHaveLength(0)
    }
  })

  it('needs --brand', async () => {
    const h = harness({})
    expect(await runCopyPhotos([], h.deps)).toBe(2)
  })
})
