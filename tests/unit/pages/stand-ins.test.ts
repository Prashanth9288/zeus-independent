// A-1.3: the stand-ins Person A built for Person B's pages and tables (contracts C8 and C15, written in
// team/contracts/pages-and-photos.md). Each test pins a name and its signature. In Phase 2 the insides are replaced
// (A-1.7, A-1.8, A-2.4, A-2.7, A-2.8, A-2.9, A-1.13) and no name or prop ever changes; a failing signature test here
// means a contract was broken, so change the contract (with Person B's review) before changing the test.
// The signature pins (expectTypeOf) fail under `pnpm typecheck`, not under `pnpm test:unit`: vitest does not check
// types, so run both.
// Behaviour pins of stand-in insides (the admin components say "not built yet", underRetailLine() returns null) are
// not part of the contract: the named later packages replace them. A-2.8 has replaced getRates()'s sample rates with
// the stored ones, so its pins below read made-up rows.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import { type AdminScreenA, adminScreensA } from '@/admin-screens-a'
import { Images } from '@/collections/Images'
import { collectionsA } from '@/collections/registry-a'
import ActivateBrandButtonDefault, { ActivateBrandButton } from '@/components/admin/ActivateBrandButton'
import PhotoUploaderDefault, { PhotoUploader } from '@/components/admin/PhotoUploader'
import TakeDownButtonDefault, { TakeDownButton } from '@/components/admin/TakeDownButton'
import { BASE_CURRENCY, formatUsd, type Rate } from '@/domain/currency'
import { underRetailLine, type UnderRetailBrand, type UnderRetailWatch } from '@/features/brand-gallery'
import { CurrencySwitcher, Money } from '@/features/currency-switcher'
import { getRates } from '@/server/fx'
import type {
  BrandPage,
  BrandSummary,
  EditionType,
  ProductionStatus,
  WatchCard,
  WatchDetailData,
} from '@/server/queries'

// The real admin screens (A-1.8 and later) read Payload's admin hooks, and Payload's admin package cannot be loaded
// outside the admin (it pulls in style files). Only the names these tests pin matter here, so the hooks are plain stubs.
vi.mock('@payloadcms/ui', () => ({
  useAuth: () => ({ user: null }),
  useDocumentInfo: () => ({}),
  useForm: () => ({ dispatchFields: () => undefined }),
  useFormFields: () => undefined,
}))

// getRates() reads the fx-rates table (A-2.8) and there is no database here: two made-up rows that nothing has
// confirmed for years.
vi.mock('@/server/fx/store', () => {
  const confirmedAt = new Date('2020-01-01T06:00:00.000Z')
  return {
    payloadStore: {
      read: async () => [
        { currency: 'INR', date: '2020-01-01', perUsd: 85, confirmedAt },
        { currency: 'EUR', date: '2020-01-01', perUsd: 0.9, confirmedAt },
      ],
    },
  }
})

const root = process.cwd()
const html = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element)
const contract = () => readFileSync(join(root, 'team', 'contracts', 'pages-and-photos.md'), 'utf8')

describe('C15 Money (stand-in: US dollars)', () => {
  it('takes one prop, usd (a number, or null for "no price yet"), and shows US dollars', () => {
    expectTypeOf(Money).parameters.toEqualTypeOf<[{ usd: number | null }]>()
    expect(html(createElement(Money, { usd: 12345 }))).toMatch(/USD\s12,345/)
    expect(html(createElement(Money, { usd: 0 }))).toMatch(/USD\s0/)
  })
  it('shows nothing when there is no price, so a blank price stays blank', () => {
    expect(html(createElement(Money, { usd: null }))).toBe('')
    expect(html(createElement(Money, { usd: Number.NaN }))).toBe('')
    expect(html(createElement(Money, { usd: Number.POSITIVE_INFINITY }))).toBe('')
    expect(html(createElement(Money, { usd: -5 }))).toBe('')
  })
  it('formatUsd (src/domain/currency) is the one place the text is made', () => {
    expectTypeOf(formatUsd).toEqualTypeOf<(amount: number) => string>()
    expect(BASE_CURRENCY).toBe('USD')
    expect(formatUsd(1234567)).toMatch(/^USD\s1,234,567$/)
    expect(formatUsd(99.6)).toMatch(/^USD\s100$/)
  })
})

describe('C15 CurrencySwitcher (stand-in: says prices are in US dollars)', () => {
  it('takes no props', () => {
    expectTypeOf(CurrencySwitcher).parameters.toEqualTypeOf<[]>()
  })
  it('renders text that says US dollars', () => {
    expect(html(createElement(CurrencySwitcher))).toContain('US dollars')
  })
})

describe('C15 getRates() (the stored rate of each currency with its date; no page calls it)', () => {
  it('takes nothing and returns, for each currency, its rate per US dollar, its date and its stale flag', async () => {
    expectTypeOf(getRates).toEqualTypeOf<() => Promise<Rate[]>>()
    expectTypeOf<Rate>().toEqualTypeOf<{ currency: string; perUsd: number; date: string; stale: boolean }>()
    const rates = await getRates()
    expect(rates.length).toBeGreaterThan(1)
    for (const rate of rates) {
      expect(rate.currency).toMatch(/^[A-Z]{3}$/)
      expect(Number.isFinite(rate.perUsd) && rate.perUsd > 0).toBe(true)
      expect(rate.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(typeof rate.stale).toBe('boolean')
    }
  })
  it('has one rate for each currency, and US dollars are exactly 1', async () => {
    const rates = await getRates()
    expect(new Set(rates.map((r) => r.currency)).size).toBe(rates.length)
    expect(rates.find((r) => r.currency === BASE_CURRENCY)).toMatchObject({ perUsd: 1, stale: false })
  })
  it('a rate that nothing has confirmed lately is flagged stale', async () => {
    const others = (await getRates()).filter((r) => r.currency !== BASE_CURRENCY)
    expect(others.length).toBeGreaterThan(0)
    expect(others.every((r) => r.stale)).toBe(true)
  })
  it('returns a fresh list each time, so a caller changing it cannot change the next answer', async () => {
    const first = await getRates()
    first[0].perUsd = 999
    first.pop()
    const second = await getRates()
    expect(second[0].perUsd).not.toBe(999)
    expect(second.length).toBeGreaterThan(first.length)
  })
  it('no file under src/app reads the rates (guide section 6.3: only Money and CurrencySwitcher do)', () => {
    // One file may start the daily job, runFxFetch(): the scheduler's address (B-3.3). It may not read the rates either.
    const jobRoute = join(root, 'src', 'app', 'api', 'cron', 'fx', 'route.ts')
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        const banned = path === jobRoute ? /getRates/ : /server\/fx|getRates/
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(name) && banned.test(readFileSync(path, 'utf8')))
          found.push(path)
      }
    }
    walk(join(root, 'src', 'app'))
    expect(found).toEqual([])
  })
})

describe('C15 underRetailLine(watch, brand) (stand-in: returns nothing)', () => {
  it('takes the two fields rule R4 reads from the watch and the brand handle, and returns text or null', () => {
    expectTypeOf(underRetailLine).toEqualTypeOf<(watch: UnderRetailWatch, brand: UnderRetailBrand) => string | null>()
    expectTypeOf<UnderRetailWatch>().toEqualTypeOf<{ editionType: EditionType; productionStatus: ProductionStatus }>()
    expectTypeOf<UnderRetailBrand>().toEqualTypeOf<{ handle: string }>()
  })
  it("takes Person B's page-data shapes as they are, so the card and the watch page can pass what they hold", () => {
    expectTypeOf<WatchCard>().toExtend<UnderRetailWatch>()
    expectTypeOf<WatchDetailData>().toExtend<UnderRetailWatch>()
    expectTypeOf<BrandSummary>().toExtend<UnderRetailBrand>()
    expectTypeOf<BrandPage['brand']>().toExtend<UnderRetailBrand>()
  })
  it('returns null for now, even for a regular watch in production (A-2.4 fills it in)', () => {
    expect(underRetailLine({ editionType: 'regular', productionStatus: 'in_production' }, { handle: 'sample-atelier' })).toBeNull()
  })
})

describe('C8 the admin components are registered by file path, so the files and their exports never move', () => {
  const components = [
    ['TakeDownButton', TakeDownButton, TakeDownButtonDefault, 'A-1.8'],
    ['ActivateBrandButton', ActivateBrandButton, ActivateBrandButtonDefault, 'A-1.14'],
    ['PhotoUploader', PhotoUploader, PhotoUploaderDefault, 'A-2.7'],
  ] as const
  // A component stops being a stand-in when its package replaces it (A-1.8 for TakeDownButton, A-1.14 for
  // ActivateBrandButton, A-2.7 for PhotoUploader). The file, both exports and "no props" stay pinned for every one; only a component that is
  // still a stand-in says "not built yet".
  const replaced: readonly string[] = ['TakeDownButton', 'ActivateBrandButton', 'PhotoUploader']
  it.each(components)('%s is a file in src/components/admin with a named and a default export, and no props', (name, named, other, later) => {
    expect(existsSync(join(root, 'src', 'components', 'admin', `${name}.tsx`))).toBe(true)
    expect(other).toBe(named)
    expectTypeOf(named).parameters.toEqualTypeOf<[]>()
    if (replaced.includes(name)) return
    const markup = html(createElement(named))
    expect(markup).toContain('not built yet')
    expect(markup).toContain(later)
  })
})

describe("A's own lists, joined by Person B's index files (B-1.3)", () => {
  it('registry-a.ts lists the photos table', () => {
    expect(collectionsA).toEqual([Images])
  })
  it('admin-screens-a.ts starts empty', () => {
    expectTypeOf(adminScreensA).toEqualTypeOf<readonly AdminScreenA[]>()
    expectTypeOf<AdminScreenA>().toEqualTypeOf<{ name: string; path: `/${string}`; component: string }>()
    expect(adminScreensA).toEqual([])
  })
})

describe('the Images table stand-in (A-1.7 finishes it)', () => {
  const names = Images.fields.map((field) => ('name' in field ? field.name : undefined))
  const field = (name: string) => Images.fields.find((f) => 'name' in f && f.name === name)

  it('is the photos table, with exactly these fields in this order', () => {
    expect(Images.slug).toBe('images')
    expect(names).toEqual(['watch', 'brand', 'url', 'position', 'alt', 'credit', 'sourceUrl', 'photoUploader', 'permission', 'fillFrame'])
  })
  it('points at the watch and the brand, and keeps the link and the permission state, never the pixels', () => {
    expect(field('watch')).toMatchObject({ type: 'relationship', relationTo: 'watches', required: true })
    expect(field('brand')).toMatchObject({ type: 'relationship', relationTo: 'brands', required: true })
    expect(field('url')).toMatchObject({ type: 'text', required: true })
    expect(field('position')).toMatchObject({ type: 'number', required: true, defaultValue: 0 })
    expect(field('fillFrame')).toMatchObject({ type: 'checkbox', defaultValue: false })
    expect(Images.upload).toBeFalsy()
  })
  it('permission has the four states of rule R9, and a new photo starts as not cleared (never shown by mistake)', () => {
    const permission = field('permission')
    expect(permission).toMatchObject({ type: 'select', required: true, defaultValue: 'not_cleared' })
    const options = (permission as { options: (string | { value: string })[] }).options.map((o) =>
      typeof o === 'string' ? o : o.value,
    )
    expect(options).toEqual(['public_credited', 'cleared', 'not_cleared', 'removed_on_request'])
  })
  it('can never be deleted, by anyone: a take-down keeps the record', async () => {
    const remove = Images.access?.delete
    expect(typeof remove).toBe('function')
    for (const role of ['owner', 'editor', 'sales', 'system', 'nonsense', undefined]) {
      const req = { user: role === undefined ? null : { role } }
      expect(await remove?.({ req } as never)).toBe(false)
    }
  })
  it('reads and writes follow the roles of src/access: sales read only, editors and the owner write', async () => {
    const check = async (access: unknown, role: string | undefined) =>
      (access as (a: unknown) => unknown)({ req: { user: role === undefined ? null : { role } } })
    for (const role of ['owner', 'editor', 'sales', 'system']) expect(await check(Images.access?.read, role)).toBe(true)
    expect(await check(Images.access?.read, undefined)).toBe(false)
    for (const role of ['owner', 'editor', 'system']) {
      expect(await check(Images.access?.create, role)).toBe(true)
      expect(await check(Images.access?.update, role)).toBe(true)
    }
    for (const role of ['sales', undefined]) {
      expect(await check(Images.access?.create, role)).toBe(false)
      expect(await check(Images.access?.update, role)).toBe(false)
    }
  })
})

describe('team/contracts/pages-and-photos.md writes every name down (C8 and C15)', () => {
  it('has the two headings and every pinned name', () => {
    const text = contract()
    expect(text).toMatch(/^## C8:/m)
    expect(text).toMatch(/^## C15:/m)
    for (const name of [
      'Money',
      'CurrencySwitcher',
      'getRates',
      'underRetailLine',
      'TakeDownButton',
      'ActivateBrandButton',
      'PhotoUploader',
      'collectionsA',
      'adminScreensA',
      'src/app/api/activation/route.ts',
    ]) {
      expect(text, name).toContain(`\`${name}`)
    }
    for (const field of ['watch', 'brand', 'url', 'position', 'alt', 'credit', 'sourceUrl', 'permission', 'fillFrame']) {
      expect(text, field).toContain(`\`${field}\``)
    }
  })
})
