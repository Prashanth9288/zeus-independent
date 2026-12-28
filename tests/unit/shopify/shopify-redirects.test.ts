// A-3.3: the 301 list for the old Shopify addresses, and the one-off script that takes the old pages off, adds the
// redirects and can put both back. Everything here is made up; the store is a stand-in.
import { describe, expect, it } from 'vitest'

import { buildRedirectList, runRedirects, type RedirectDeps } from '@/server/shopify/redirects'

import { fakeStore } from './fake-store'

const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
const entry = (handle: string, brand?: string) => ({
  id: `gid://shopify/Metaobject/${handle}`,
  handle,
  fields: brand ? [{ key: 'brand', value: brand }] : [],
})

const files = (): Record<string, string> => ({
  'export/metaobjects/zi_brand.jsonl': lines([entry('atelier'), entry('forge'), entry('unloaded')]),
  'export/metaobjects/zi_watch.jsonl': lines([
    entry('atelier-one', 'atelier'),
    entry('atelier-two', 'atelier'),
    entry('forge-one', 'forge'),
    entry('lost-one', 'nowhere'),
  ]),
  'extract/brands.jsonl': lines([
    { handle: 'atelier-new', sourceHandle: 'atelier', status: 'active' },
    { handle: 'forge', sourceHandle: 'forge', status: 'draft' },
  ]),
  'extract/watches.jsonl': lines([
    { handle: 'atelier-one-new', sourceHandle: 'atelier-one', status: 'active', brand: 'atelier-new', shopifySource: 'metaobject' },
    { handle: 'atelier-two', sourceHandle: 'atelier-two', status: 'draft', brand: 'atelier-new', shopifySource: 'metaobject' },
    { handle: 'forge-one', sourceHandle: 'forge-one', status: 'active', brand: 'forge', shopifySource: 'metaobject' },
    { handle: 'theme-only', sourceHandle: 'theme-only', status: 'active', brand: 'atelier-new', shopifySource: 'theme_file' },
  ]),
})

const env = {
  SHOPIFY_DEV_SHOP: 'made-up-dev.myshopify.com',
  SHOPIFY_DEV_WRITE_TOKEN: 'made-up-dev-token',
  SHOPIFY_SHOP: 'made-up-live.myshopify.com',
}

function setup(storeSeed: Parameters<typeof fakeStore>[0] = {}, texts = files()) {
  const { store, fetch } = fakeStore(storeSeed)
  const out: string[] = []
  const errors: string[] = []
  const waits: number[] = []
  const deps: RedirectDeps = {
    env,
    fetch,
    sleep: async (ms) => void waits.push(ms),
    readText: async (path) => texts[path.replace(/\\/g, '/')] ?? null,
    writeText: async (path, text) => void (texts[path.replace(/\\/g, '/')] = text),
    appendLine: async (path, line) => {
      const key = path.replace(/\\/g, '/')
      texts[key] = `${texts[key] ?? ''}${line}\n`
    },
    log: (line) => out.push(line),
    fail: (line) => errors.push(line),
  }
  return { store, texts, deps, out, errors, waits }
}

const seed = () => ({
  brands: ['atelier', 'forge'].map((h) => ({ id: `gid://shopify/Metaobject/${h}`, handle: h, status: 'ACTIVE' as const })),
  watches: [
    ...['atelier-one', 'atelier-two', 'forge-one'].map((h) => ({
      id: `gid://shopify/Metaobject/${h}`,
      handle: h,
      status: 'ACTIVE' as const,
    })),
    { id: 'gid://shopify/Metaobject/lost-one', handle: 'lost-one', status: 'DRAFT' as const },
  ],
})

const run = ['--export', 'export', '--extract', 'extract']
const listed = (csv: string) => Object.fromEntries(csv.trim().split('\n').slice(1).map((l) => [l.split(',')[0], l.split(',').slice(1)]))

describe('the list of old addresses', () => {
  it('sends each to its new page, and one without an active page to the agreed fallback', async () => {
    const { deps, texts, store } = setup()
    expect(await runRedirects([...run, '--out', 'list.csv'], deps)).toBe(0)
    expect(listed(texts['list.csv'])).toEqual({
      '/pages/zeus-independent': ['/apps/zi', 'hub', ''],
      '/pages/zi-brand/atelier': ['/apps/zi/brands/atelier-new', 'brand', ''],
      '/pages/zi-brand/forge': ['/apps/zi', 'brand', 'not-active'],
      '/pages/zi-brand/unloaded': ['/apps/zi', 'brand', 'not-loaded'],
      '/pages/zi-watch/atelier-one': ['/apps/zi/brands/atelier-new/atelier-one-new', 'watch', ''],
      '/pages/zi-watch/atelier-two': ['/apps/zi/brands/atelier-new', 'watch', 'not-active'],
      '/pages/zi-watch/forge-one': ['/apps/zi', 'watch', 'not-active'],
      '/pages/zi-watch/lost-one': ['/apps/zi', 'watch', 'not-loaded'],
    })
    expect(store.requests).toEqual([])
  })

  // Issue 95, point 5: a real export names a watch's brand by its record id, not by its handle.
  it('sends a watch that was not loaded to the page of its brand, when the export names the brand by id', async () => {
    const { deps, texts } = setup({}, {
      ...files(),
      'export/metaobjects/zi_watch.jsonl': lines([
        entry('atelier-lost', entry('atelier').id),
        entry('forge-lost', entry('forge').id),
        entry('nobody-lost', 'gid://shopify/Metaobject/not-in-the-export'),
      ]),
    })
    expect(await runRedirects([...run, '--out', 'list.csv'], deps)).toBe(0)
    expect(listed(texts['list.csv'])).toMatchObject({
      '/pages/zi-watch/atelier-lost': ['/apps/zi/brands/atelier-new', 'watch', 'not-loaded'],
      '/pages/zi-watch/forge-lost': ['/apps/zi', 'watch', 'not-loaded'],
      '/pages/zi-watch/nobody-lost': ['/apps/zi', 'watch', 'not-loaded'],
    })
  })

  it('has no watch page address for a watch that only ever lived in a theme file', () => {
    const list = buildRedirectList(
      { brands: [], watches: [] },
      { brands: [], watches: [{ handle: 't', sourceHandle: 't', status: 'active', brand: 'b', shopifySource: 'theme_file' }] },
    )
    expect(list.map((r) => r.path)).toEqual(['/pages/zeus-independent'])
  })

  it('is printed when no file is named, and compared with the approved list when one is', async () => {
    const first = setup()
    await runRedirects([...run, '--out', 'approved.csv'], first.deps)
    const same = setup({}, { ...first.texts })
    expect(await runRedirects([...run, '--baseline', 'approved.csv'], same.deps)).toBe(0)
    expect(same.out.join('\n')).toContain('/pages/zi-brand/atelier -> /apps/zi/brands/atelier-new')

    const changed = setup({}, {
      ...first.texts,
      'extract/brands.jsonl': lines([{ handle: 'forge', sourceHandle: 'forge', status: 'active' }]),
    })
    expect(await runRedirects([...run, '--baseline', 'approved.csv'], changed.deps)).toBe(1)
    expect(changed.errors.join('\n')).toContain('/pages/zi-brand/forge')
  })

  it('stops when a file it needs is missing or a line is not readable', async () => {
    const missing = setup({}, {})
    expect(await runRedirects(run, missing.deps)).toBe(1)
    const broken = setup({}, { ...files(), 'extract/brands.jsonl': '{"handle": 1}\n' })
    expect(await runRedirects(run, broken.deps)).toBe(1)
    expect(broken.errors.join('\n')).toContain('brands.jsonl line 1')
  })
})

describe('adding the redirects', () => {
  it('takes each live page off before its redirect, leaves what is not live, and records every step', async () => {
    const { deps, store, texts } = setup(seed())
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(0)
    expect(store.writes.indexOf('DRAFT atelier')).toBeLessThan(store.writes.indexOf('redirect /pages/zi-brand/atelier'))
    expect(store.writes).toContain('DRAFT zeus-independent')
    expect(store.redirects.map((r) => r.path).sort()).toEqual([
      '/pages/zeus-independent',
      '/pages/zi-brand/atelier',
      '/pages/zi-brand/forge',
      '/pages/zi-watch/atelier-one',
      '/pages/zi-watch/atelier-two',
      '/pages/zi-watch/forge-one',
    ])
    expect(store.writes.join(' ')).not.toContain('lost-one')
    const record = texts['record.jsonl'].trim().split('\n').map((l) => JSON.parse(l))
    expect(record.filter((r) => r.action === 'page-off')).toHaveLength(6)
    expect(record.filter((r) => r.action === 'redirect-made')).toHaveLength(6)
    expect(new Set(record.map((r) => r.shop))).toEqual(new Set(['made-up-dev.myshopify.com']))
  })

  it('changes nothing on a second run', async () => {
    const first = setup(seed())
    await runRedirects([...run, '--apply', '--record', 'record.jsonl'], first.deps)
    const before = [...first.store.writes]
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], first.deps)).toBe(0)
    expect(first.store.writes).toEqual(before)
  })

  it('leaves a redirect someone else made, and its page, alone', async () => {
    const theirs = { id: 'gid://shopify/UrlRedirect/1', path: '/pages/zi-brand/atelier', target: '/collections/all' }
    const { deps, store, errors } = setup({ ...seed(), redirects: [theirs] })
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(1)
    expect(store.redirects).toContainEqual(theirs)
    expect(store.writes).not.toContain('DRAFT atelier')
    expect(errors.join('\n')).toContain('/pages/zi-brand/atelier')
  })

  it('finishes a page it took off before the redirect failed, on the next run', async () => {
    const { deps, store } = setup({ brands: seed().brands.slice(0, 1), hubPublished: false })
    store.failures.push(undefined as never, 'error')
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(1)
    expect(store.redirects).toEqual([])
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(0)
    expect(store.redirects.map((r) => r.path)).toEqual(['/pages/zi-brand/atelier'])
  })

  it('waits and tries again when Shopify asks it to slow down', async () => {
    const { deps, store, waits } = setup({ brands: seed().brands.slice(0, 1), hubPublished: false })
    store.failures.push('throttled')
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(0)
    expect(waits.length).toBeGreaterThan(0)
    expect(store.redirects).toHaveLength(1)
  })

  it('stops after three failures in a row', async () => {
    const { deps, store, errors } = setup(seed())
    store.failures.push('error', 'error', 'error', 'error', 'error')
    expect(await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)).toBe(1)
    expect(errors.join('\n')).toContain('three failures')
    expect(store.writes).toEqual([])
    expect(store.failures).toHaveLength(2)
  })
})

// Issue 95, point 2: the store can carry out a change whose answer never arrives.
describe('a change whose answer is lost', () => {
  const apply = [...run, '--apply', '--record', 'record.jsonl']
  const undo = ['--rollback', 'record.jsonl', '--apply']
  const onePage = () => setup({ brands: seed().brands.slice(0, 1), hubPublished: false })
  const loseAnswer = (deps: RedirectDeps, name: string) => {
    const real = deps.fetch
    let lost = false
    deps.fetch = async (url, init) => {
      const answer = await real(url, init)
      if (lost || !init.body.includes(`mutation ${name}`)) return answer
      lost = true
      throw new Error('the made-up answer never came')
    }
  }

  it('is known to the rollback when it was a page taken off', async () => {
    const { deps, store } = onePage()
    loseAnswer(deps, 'ZiEntryStatus')
    expect(await runRedirects(apply, deps)).toBe(1)
    expect(store.brands[0].status).toBe('DRAFT')
    expect(await runRedirects(undo, deps)).toBe(0)
    expect(store.brands[0].status).toBe('ACTIVE')
  })

  it('is finished by the next run when it was a page taken off', async () => {
    const { deps, store } = onePage()
    loseAnswer(deps, 'ZiEntryStatus')
    await runRedirects(apply, deps)
    expect(await runRedirects(apply, deps)).toBe(0)
    expect(store.redirects.map((r) => r.path)).toEqual(['/pages/zi-brand/atelier'])
  })

  it('is known to the rollback when it was a redirect, also after another run', async () => {
    for (const again of [false, true]) {
      const { deps, store } = onePage()
      loseAnswer(deps, 'ZiRedirectCreate')
      expect(await runRedirects(apply, deps)).toBe(1)
      expect(store.redirects).toHaveLength(1)
      if (again) expect(await runRedirects(apply, deps)).toBe(0)
      expect(await runRedirects(undo, deps)).toBe(0)
      expect(store.redirects).toEqual([])
      expect(store.brands[0].status).toBe('ACTIVE')
    }
  })

  it('is not confused with a change Shopify refused: the rollback changes nothing then', async () => {
    const { deps, store } = onePage()
    store.failures.push('error')
    expect(await runRedirects(apply, deps)).toBe(1)
    expect(await runRedirects(undo, deps)).toBe(0)
    expect(store.writes).toEqual([])
  })

  it('cannot happen unrecorded: when the record cannot be written, nothing is changed', async () => {
    const { deps, store } = setup(seed())
    deps.appendLine = async () => {
      throw new Error('the made-up disk is full')
    }
    expect(await runRedirects(apply, deps)).toBe(1)
    expect(store.writes).toEqual([])
  })
})

describe('the rollback', () => {
  it('re-publishes exactly the pages the script took off and removes exactly the redirects it added', async () => {
    const theirs = { id: 'gid://shopify/UrlRedirect/1', path: '/pages/old-offer', target: '/collections/all' }
    const { deps, store } = setup({ ...seed(), redirects: [theirs] })
    await runRedirects([...run, '--apply', '--record', 'record.jsonl'], deps)
    store.writes.length = 0

    expect(await runRedirects(['--rollback', 'record.jsonl'], deps)).toBe(0)
    expect(store.writes).toEqual([])

    expect(await runRedirects(['--rollback', 'record.jsonl', '--apply'], deps)).toBe(0)
    expect(store.redirects).toEqual([theirs])
    expect(store.brands.map((b) => b.status)).toEqual(['ACTIVE', 'ACTIVE'])
    expect(store.watches.map((w) => [w.handle, w.status])).toContainEqual(['lost-one', 'DRAFT'])
    expect(store.hub.isPublished).toBe(true)
    expect(store.writes.filter((w) => w.startsWith('remove '))).toHaveLength(6)
    expect(store.writes.indexOf('ACTIVE atelier')).toBeGreaterThan(store.writes.indexOf('remove /pages/zi-brand/atelier'))

    store.writes.length = 0
    expect(await runRedirects(['--rollback', 'record.jsonl', '--apply'], deps)).toBe(0)
    expect(store.writes).toEqual([])
  })

  it('undoes nothing that was recorded for another store', async () => {
    const texts = { 'record.jsonl': lines([{ shop: 'another.myshopify.com', action: 'redirect-made', id: 'x', path: '/a', target: '/b' }]) }
    const { deps, store, errors } = setup(seed(), texts)
    expect(await runRedirects(['--rollback', 'record.jsonl', '--apply'], deps)).toBe(1)
    expect(store.writes).toEqual([])
    expect(errors.join('\n')).toContain('another.myshopify.com')
  })
})
