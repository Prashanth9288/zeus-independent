// @vitest-environment jsdom
// B-2.8 finish check (PRD PUB-13, PUB-10): the Done-when line, page type by page type. Each public route is drawn the
// way Next draws it, inside the one root layout, with the B-1.4 sample stand-ins as its data (made-up values only):
// every page shows the disclaimer, the written-quote line and the duties notice; every photo on it has its credit and
// removal link; and the retail price is drawn by one component only, the watch page's, which labels and dates it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  permanentRedirect: () => {
    throw new Error('REDIRECT')
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
// The real one reads exchange rates from the database before it draws its children.
vi.mock('@/features/currency-switcher', async (original) => ({
  ...(await original<object>()),
  CurrencyRates: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const { default: RootLayout } = await import('@/app/(frontend)/layout')
const { default: HubRoute } = await import('@/app/(frontend)/page')
const { default: BrandRoute } = await import('@/app/(frontend)/brands/[brand]/page')
const { default: WatchRoute } = await import('@/app/(frontend)/brands/[brand]/[watch]/page')
const { default: WatchSheetRoute } = await import('@/app/(frontend)/brands/[brand]/@sheet/(.)[watch]/page')
const { default: ComparePage } = await import('@/app/(frontend)/compare/page')
const { default: NotFound } = await import('@/app/(frontend)/not-found')
const { DUTIES_NOTICE, ESTIMATE_DISCLAIMER, WRITTEN_QUOTE_LINE } = await import('@/features/legal')

const LINES = [ESTIMATE_DISCLAIMER, WRITTEN_QUOTE_LINE, DUTIES_NOTICE]
const none = Promise.resolve({})

// Sample Atelier and Sample Maison are the stand-ins' active brands; every sample watch has one photo. The /<lang>/
// pages are left out: no other language is on yet (EXTRA_LANGUAGES is empty until AP-40), so they answer "not found";
// they are under the same root layout, which the file check below holds.
const PAGES: [string, () => Promise<React.ReactNode>][] = [
  ['hub', async () => HubRoute({ searchParams: none })],
  ['brand page', async () => BrandRoute({ params: Promise.resolve({ brand: 'sample-atelier' }), searchParams: none })],
  ['watch page', async () => WatchRoute({ params: Promise.resolve({ brand: 'sample-atelier', watch: 'sample-atelier-001' }) })],
  [
    'watch sheet over the brand page',
    async () => WatchSheetRoute({ params: Promise.resolve({ brand: 'sample-atelier', watch: 'sample-atelier-001' }) }),
  ],
  [
    'compare page with two watches',
    async () =>
      ComparePage({ searchParams: Promise.resolve({ w: 'sample-atelier/sample-atelier-001,sample-maison/sample-maison-001' }) }),
  ],
  ['compare page with nothing chosen', async () => ComparePage({ searchParams: none })],
  ['not-found page', async () => <NotFound />],
]

async function draw(route: () => Promise<React.ReactNode>): Promise<Document> {
  const markup = renderToStaticMarkup(await RootLayout({ children: await route() }))
  return new DOMParser().parseFromString(markup, 'text/html')
}
const removalLinks = (root: ParentNode) =>
  [...root.querySelectorAll('a')].filter((a) => a.textContent?.trim() === 'Ask us to remove it')

describe('every public page shows the three legal lines (B-2.8)', () => {
  it.each(PAGES)('%s: once, in the site footer, after the page', async (_name, route) => {
    const doc = await draw(route)
    const footers = doc.body.querySelectorAll('footer')
    expect(footers).toHaveLength(1)
    expect(doc.querySelector('main')!.compareDocumentPosition(footers[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const line of LINES) expect(footers[0]!.textContent).toContain(line)
  })

  it.each(PAGES.filter(([name]) => name.startsWith('brand') || name.startsWith('watch')))(
    '%s: the lines are in the page itself too, beside the prices',
    async (_name, route) => {
      const main = (await draw(route)).querySelector('main')!
      for (const line of LINES) expect(main.textContent).toContain(line)
    },
  )

  it('no public page can leave the footer out: every page file is under the one root layout that draws it', () => {
    const app = join(process.cwd(), 'src', 'app')
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]))
    const parts = (path: string) => relative(app, path).split(sep)
    const all = files(app)
    // Payload's admin is not a public page; everything else a visitor can open is under (frontend).
    const pages = all.filter((path) => /^page\.tsx?$/.test(parts(path).at(-1)!) && parts(path)[0] !== '(payload)')
    expect(pages.length).toBeGreaterThan(0)
    for (const page of pages) expect(parts(page)[0], relative(app, page)).toBe('(frontend)')
    // A second root layout (its own <html ...> element) under (frontend) would draw pages without the footer. A comment
    // that only names the tag, as the [lang] layout's does, is not one.
    const roots = all.filter((path) => parts(path)[0] === '(frontend)' && /^layout\.tsx?$/.test(parts(path).at(-1)!))
      .filter((path) => readFileSync(path, 'utf8').match(/<html\s/))
    expect(roots.map((path) => relative(app, path))).toEqual([join('(frontend)', 'layout.tsx')])
  })
})

describe('every photo on every public page has its credit and removal link (B-2.8)', () => {
  it.each(PAGES)('%s', async (name, route) => {
    const main = (await draw(route)).querySelector('main')!
    const images = [...main.querySelectorAll('img')]
    // The pages that show watches show their photos; the hub, the empty compare page and not-found show none.
    const expected = /brand page|watch|compare page with two/.test(name)
    expect(images.length > 0, `${name} shows photos`).toBe(expected)
    for (const img of images) {
      const box = img.closest('li, figure')
      expect(box, img.getAttribute('src') ?? '').not.toBeNull()
      expect(box!.textContent).toMatch(/Photo: \S/)
      expect(removalLinks(box!)).toHaveLength(1)
    }
    expect(removalLinks(main)).toHaveLength(images.length)
  })
})

describe('each retail price carries its label and date (B-2.8)', () => {
  it('only the watch page draws a retail price; legal.test.tsx proves it is labelled and dated there', () => {
    const roots = [join(process.cwd(), 'src', 'features'), join(process.cwd(), 'src', 'app', '(frontend)'), join(process.cwd(), 'src', 'components', 'ui')]
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return files(path)
        return /\.tsx?$/.test(name) ? [path] : []
      })
    const drawing = roots
      .flatMap(files)
      .filter((path) => /retailPrice(Usd|Original)/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(process.cwd(), path).split(sep).join('/'))
    expect(drawing).toEqual(['src/features/watch-detail/WatchDetail.tsx'])
  })
})
