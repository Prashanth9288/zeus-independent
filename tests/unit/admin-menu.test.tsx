// @vitest-environment jsdom
// B-1.3 follow-up: the custom admin screens have a menu link and stand inside Payload's own page (sidebar, header).
// Payload gives a custom screen neither. A person sees only the links their role may open. Made-up users only.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render, screen, within } from '@testing-library/react'
import type { AdminViewServerProps, Config } from 'payload'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Role } from '@/access/roles'

// Payload's own page and parts load style files that only its bundler can read.
vi.mock('@/components/admin/PayloadShell', () => ({
  PayloadShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <div data-testid="payload-page" data-title={title}>
      {children}
    </div>
  ),
}))
vi.mock('@payloadcms/ui', () => ({
  Link: ({ prefetch: _, ...props }: { prefetch?: boolean; href: string }) => <a {...props} />,
  NavGroup: ({ label, isOpen, children }: { label: string; isOpen?: boolean; children: ReactNode }) => (
    <div role="group" aria-label={label} data-open={String(isOpen)}>
      {children}
    </div>
  ),
}))
let pathname = '/admin'
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({}) }))

const { adminScreens } = await import('@/admin-screens')
const { AdminMenu, menuFor, MENU } = await import('@/components/admin/AdminMenu')
const { LeadLookup } = await import('@/components/admin/LeadLookup')
const { MarketQueue } = await import('@/components/admin/MarketQueue')
const { StaleReport } = await import('@/components/admin/StaleReport')
const { PhotoRights } = await import('@/components/admin/PhotoRights')
const { TwoFactor, TwoFactorSignIn } = await import('@/components/admin/TwoFactor')

afterEach(() => {
  cleanup()
  pathname = '/admin'
})

const REPORTS = [
  { href: '/admin/market-queue', label: 'Market-note queue' },
  { href: '/admin/stale-data', label: 'Stale data' },
  { href: '/admin/photo-rights', label: 'Photo rights' },
]
const LOOKUP = { href: '/admin/lead-lookup', label: 'Code lookup' }
const TWO_FACTOR = { href: '/admin/two-factor', label: 'Two-factor login' }

describe('the links of the menu', () => {
  it.each([
    ['owner', [LOOKUP, ...REPORTS, TWO_FACTOR]],
    ['sales', [LOOKUP, ...REPORTS, TWO_FACTOR]],
    ['editor', [...REPORTS, TWO_FACTOR]],
    ['system', []], // the importer never signs in to the admin
  ] as const)('%s sees what that role may open', (role, links) => {
    expect(menuFor({ role })).toEqual(links)
  })

  it('nobody signed in, or a role nobody knows, sees none', () => {
    for (const user of [null, undefined, {}, { role: null }, { role: 'admin' as Role }]) expect(menuFor(user)).toEqual([])
  })

  it('no screen can be left out: only the sign-in page has no link', () => {
    const linked = MENU.map((entry) => entry.screen)
    expect(Object.keys(adminScreens).filter((name) => !linked.includes(name))).toEqual(['twoFactorSignIn'])
  })

  it.each(MENU)('the link to $screen asks for the same right as the screen itself', ({ screen: name, action }) => {
    const file = String(adminScreens[name]!.Component).split('#')[0]
    const source = readFileSync(join(process.cwd(), 'src', `${file}.tsx`), 'utf8')
    const asked = [...source.matchAll(/requireScreen\([^)]*?'([a-z:-]+)'\)/g)].map((match) => match[1])
    expect(new Set(asked)).toEqual(new Set([action]))
  })
})

describe('the menu in the sidebar', () => {
  const people = { id: 7, collection: 'users' }
  const draw = async (role: Role, value?: unknown) => {
    const find = vi.fn().mockResolvedValue({ docs: value === undefined ? [] : [{ value }] })
    const menu = await AdminMenu({ payload: { find }, user: { ...people, role } } as never)
    render(<>{menu}</>)
    return find
  }

  it('is one group with a link to each screen', async () => {
    await draw('sales')
    const links = within(screen.getByRole('group', { name: 'Tools' })).getAllByRole('link')
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(
      [LOOKUP, ...REPORTS, TWO_FACTOR].map((link) => [link.label, link.href]),
    )
  })

  it('marks the screen that is open', async () => {
    pathname = '/admin/stale-data'
    await draw('owner')
    expect(screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual([
      'Stale data',
    ])
  })

  it('stays closed for a person who closed it, and reads only that person’s own choice', async () => {
    const find = await draw('owner', { groups: { Tools: { open: false } } })
    expect(screen.getByRole('group', { name: 'Tools' }).dataset.open).toBe('false')
    const { collection, where } = find.mock.calls[0]![0]
    expect(collection).toBe('payload-preferences')
    expect(JSON.stringify(where)).toContain('{"user.value":{"equals":7}}')
    cleanup()
    await draw('owner', { groups: { Collections: { open: false } } })
    expect(screen.getByRole('group', { name: 'Tools' }).dataset.open).not.toBe('false')
  })

  it('is not there, and asks the database nothing, for someone with no link', async () => {
    const find = await draw('system')
    expect(screen.queryByRole('group')).toBeNull()
    expect(find).not.toHaveBeenCalled()
  })
})

describe('the config', () => {
  it('has the menu after its links, and keeps what was there', async () => {
    const { plugins } = await import('@/plugins')
    let config = {
      collections: [],
      admin: { user: 'users', components: { views: adminScreens, afterNavLinks: ['/other#Other'] } },
    } as unknown as Config
    for (const plugin of plugins) config = await plugin(config)
    expect(config.admin?.components?.afterNavLinks).toEqual(['/other#Other', '/components/admin/AdminMenu#AdminMenu'])
    expect(config.admin?.components?.views).toBe(adminScreens)
    expect(config.admin?.user).toBe('users')
  })

  it('can find the menu: Payload leaves out, without an error, a component that is missing from its map', () => {
    const map = readFileSync('src/app/(payload)/admin/importMap.js', 'utf8')
    expect(map).toContain('"/components/admin/AdminMenu#AdminMenu"')
  })
})

describe('the page around a screen', () => {
  type Screen = (props: AdminViewServerProps) => ReactElement | Promise<ReactElement>
  const SCREENS: [string, Screen][] = [
    ['leadLookup', LeadLookup],
    ['marketQueue', MarketQueue],
    ['staleData', StaleReport],
    ['photoRights', PhotoRights],
    ['twoFactor', TwoFactor],
  ]
  const draw = async (Screen: Screen, user: object | null, payload: object = {}) =>
    render(await Screen({ initPageResult: { req: { user, payload } } } as never))

  it.each(SCREENS)('%s: someone who may not see it keeps the sidebar, and gets no data', async (name, Screen) => {
    // No payload at all: a screen that read anything here would throw.
    await draw(Screen, { id: 7, role: 'system' })
    const page = screen.getByTestId('payload-page')
    expect(within(page).getByText('You do not have access to this screen.')).toBeTruthy()
    expect(within(page).queryByRole('link', { name: 'Sign in' })).toBeNull()
    // One name everywhere: the browser's tab, the menu, the header and the title.
    const title = (adminScreens[name] as { meta?: { title?: string } }).meta?.title
    expect(page.dataset.title).toBe(title)
    expect(within(page).getByRole('heading', { level: 1 }).textContent).toBe(title)
  })

  it.each(SCREENS)('%s: a signed-out visitor gets no sidebar, only the way to sign in', async (_, Screen) => {
    await draw(Screen, null)
    expect(screen.queryByTestId('payload-page')).toBeNull()
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      Screen === TwoFactor ? '/admin/sign-in' : '/admin/login',
    )
  })

  it('a person who may see it has the screen inside the page', async () => {
    await draw(TwoFactor, { id: 7, role: 'sales' }, { findByID: async () => ({ twoFactorEnabled: false }) })
    expect(within(screen.getByTestId('payload-page')).getByText(/6-digit code/)).toBeTruthy()
    expect(screen.queryByText('You do not have access to this screen.')).toBeNull()
  })

  it('the sign-in page has no sidebar', async () => {
    await draw(TwoFactorSignIn, null)
    expect(screen.queryByTestId('payload-page')).toBeNull()
  })
})
