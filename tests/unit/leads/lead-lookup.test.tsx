// @vitest-environment jsdom
// B-2.12 (PRD LEAD-2): a sales user types a ZI- code and sees the watch record, its photos and the enquiry clicks.
// Only owner and sales may use the screen and its endpoint (can(role, 'lead:lookup')): signed out gets 401, any
// other signed-in role 403. The answer never carries a lead's name or contact.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { TypedUser } from 'payload'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Role } from '@/access/roles'
import { requireScreen } from '@/access/require-screen'
import { LeadLookup } from '@/components/admin/LeadLookup'
import { LeadLookupForm } from '@/components/admin/LeadLookupForm'
import { enquiryUrl, sellUrl, takedownUrl } from '@/domain/whatsapp/links'
import { leadCodeOf, listWatchPhotos, lookupLead, parseLeadCode } from '@/server/leads/lookup'

// Payload's own page around the screen loads style files that only its bundler can read.
vi.mock('@/components/admin/PayloadShell', () => ({ PayloadShell: ({ children }: { children: ReactNode }) => children }))

// The route file imports the real config and getPayload; both are replaced by the fake below.
let current: FakePayload
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({ getPayload: vi.fn(async () => current) }))

type Doc = Record<string, unknown>
type FindArgs = {
  collection: string
  where?: { [field: string]: { equals?: unknown } }
  sort?: string
  limit?: number
  depth?: number
  user?: unknown
  overrideAccess?: boolean
}
type FakePayload = {
  auth: ReturnType<typeof vi.fn>
  find: ReturnType<typeof vi.fn>
  finds: FindArgs[]
}

const brand = { id: 3, handle: 'f-p-journe', name: 'F.P. Journe', story: 'not for this screen' }
const watchDoc = {
  id: 7,
  handle: 'fpj-cb',
  title: 'Chronomètre Bleu',
  reference: 'CB',
  status: 'draft',
  brand,
  holdReasons: ['no photo'],
  percentClaim: { percent: 12, mrpUrl: 'https://example.test/mrp' },
  retailPriceUsd: 50000,
}
// Stored oldest first, so only a newest-first sort puts them in the right order.
const lead = (id: number, code: string, createdAt: string, type = 'enquiry'): Doc => ({
  id,
  type,
  code,
  watch: code === 'ZI-SELL' ? null : 7,
  brand: code === 'ZI-SELL' ? null : 3,
  page: '/watches/fpj-cb',
  country: 'IN',
  currency: 'INR',
  utmSource: 'instagram',
  name: 'Test Person',
  contact: '+91 90000 00000',
  consentAt: '2026-12-01T00:00:00.000Z',
  assignedTo: 2,
  createdAt,
  updatedAt: createdAt,
})
const leads: Doc[] = [
  lead(1, 'ZI-fpj-cb', '2026-12-01T10:00:00.000Z'),
  lead(2, 'ZI-SELL-fpj-cb', '2026-12-02T10:00:00.000Z', 'sell'),
  lead(3, 'ZI-fpj-cb', '2026-12-03T10:00:00.000Z'),
  lead(4, 'ZI-SELL', '2026-12-04T10:00:00.000Z', 'sell'),
  lead(5, 'ZI-other', '2026-12-05T10:00:00.000Z'),
]

function fakePayload(user: { id: number; role: Role } | null, rows: Doc[] = leads): FakePayload {
  const finds: FindArgs[] = []
  const find = vi.fn(async (args: FindArgs) => {
    finds.push(args)
    const table: Doc[] = args.collection === 'watches' ? [watchDoc] : args.collection === 'leads' ? rows : []
    let docs = table.filter((doc) =>
      Object.entries(args.where ?? {}).every(([field, test]) => doc[field as keyof typeof doc] === test.equals),
    )
    if (args.sort === '-createdAt') docs = [...docs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    const limit = args.limit ?? 10
    return { docs: docs.slice(0, limit), totalDocs: docs.length, hasNextPage: docs.length > limit }
  })
  return { auth: vi.fn(async () => ({ user, permissions: {} })), find, finds }
}

const person = (role: Role) => ({ id: 2, role, email: `${role}@example.test` })
// lookupLead takes Payload's full user type; the fields it reads are the same.
const salesUser = person('sales') as unknown as TypedUser
const call = async (code: string | null, user: ReturnType<typeof person> | null) => {
  current = fakePayload(user)
  const { GET } = await import('@/app/api/lead-lookup/route')
  const url = new URL('http://localhost/api/lead-lookup')
  if (code !== null) url.searchParams.set('code', code)
  const response = await GET(new Request(url, { headers: { cookie: 'payload-token=test' } }))
  return { response, body: (await response.json()) as Record<string, unknown> }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('parseLeadCode', () => {
  it.each([
    ['ZI-fpj-cb', { kind: 'enquiry', handle: 'fpj-cb' }],
    ['  zi-fpj-cb \n', { kind: 'enquiry', handle: 'fpj-cb' }],
    ['Zi-fpj_cb-', { kind: 'enquiry', handle: 'fpj_cb-' }],
    ['ZI-SELL-fpj-cb', { kind: 'sell', handle: 'fpj-cb' }],
    ['zi-SELL-fpj-cb', { kind: 'sell', handle: 'fpj-cb' }],
    ['ZI-SELL', { kind: 'sell-general' }],
    [' ZI-SELL ', { kind: 'sell-general' }],
    ['ZI-PHOTO-fpj-cb', { kind: 'photo', handle: 'fpj-cb' }],
    // The markers SELL and PHOTO are upper case, as links.ts writes them; in lower case they are part of a handle.
    ['ZI-sell-fpj-cb', { kind: 'enquiry', handle: 'sell-fpj-cb' }],
  ])('%j -> %j', (code, parsed) => {
    expect(parseLeadCode(code)).toEqual(parsed)
  })

  it.each([
    '',
    '   ',
    'fpj-cb',
    'ZI-',
    'ZI-FPJ-CB',
    'ZI-SELL-',
    'ZI-SELL-FPJ-CB',
    'ZI-PHOTO',
    'ZI-PHOTO-',
    'ZI-Sell',
    'ZI-fpj cb',
    'ZI-../users',
    'ZI--fpj',
    'ZX-fpj-cb',
    `ZI-${'a'.repeat(300)}`,
  ])('refuses %j', (code) => {
    expect(parseLeadCode(code)).toBeNull()
  })

  it('reads every code the WhatsApp links write, and writes it back exactly', () => {
    const w = { handle: 'fpj-cb', brandName: 'F.P. Journe', reference: 'CB', title: 'Chronomètre Bleu' }
    const codeIn = (url: string) => /\((ZI-[^)]+)\)/.exec(new URL(url).searchParams.get('text') ?? '')![1]
    const written = [enquiryUrl(w), sellUrl(w), sellUrl(), takedownUrl(w.handle, 'https://example.test/a.jpg')].map(
      codeIn,
    )
    expect(written).toEqual(['ZI-fpj-cb', 'ZI-SELL-fpj-cb', 'ZI-SELL', 'ZI-PHOTO-fpj-cb'])
    for (const code of written) expect(leadCodeOf(parseLeadCode(code)!)).toBe(code)
    expect(leadCodeOf(parseLeadCode('  zi-fpj-cb ')!)).toBe('ZI-fpj-cb')
  })
})

describe('GET /api/lead-lookup', () => {
  it('signed out: 401, nothing is read', async () => {
    const { response, body } = await call('ZI-fpj-cb', null)
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toEqual({ error: expect.any(String) })
    expect(current.find).not.toHaveBeenCalled()
  })

  it.each(['editor', 'system'] as const)('%s: 403, nothing is read', async (role) => {
    const { response, body } = await call('ZI-fpj-cb', person(role))
    expect(response.status).toBe(403)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toEqual({ error: expect.any(String) })
    expect(current.find).not.toHaveBeenCalled()
  })

  it('passes the request headers to Payload to find the caller', async () => {
    await call('ZI-fpj-cb', person('sales'))
    const { headers } = current.auth.mock.calls[0][0] as { headers: Headers }
    expect(headers.get('cookie')).toBe('payload-token=test')
  })

  it.each(['sales', 'owner'] as const)('%s finds the watch and its enquiry clicks, newest first', async (role) => {
    const { response, body } = await call('ZI-fpj-cb', person(role))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toEqual({
      code: 'ZI-fpj-cb',
      kind: 'enquiry',
      watch: {
        id: 7,
        handle: 'fpj-cb',
        title: 'Chronomètre Bleu',
        reference: 'CB',
        status: 'draft',
        brand: { id: 3, name: 'F.P. Journe' },
      },
      photos: [],
      clicks: [
        {
          id: 3,
          createdAt: '2026-12-03T10:00:00.000Z',
          type: 'enquiry',
          page: '/watches/fpj-cb',
          country: 'IN',
          currency: 'INR',
          utmSource: 'instagram',
        },
        {
          id: 1,
          createdAt: '2026-12-01T10:00:00.000Z',
          type: 'enquiry',
          page: '/watches/fpj-cb',
          country: 'IN',
          currency: 'INR',
          utmSource: 'instagram',
        },
      ],
      truncated: false,
    })
  })

  it('reads as the caller, with access rules on (overrideAccess: false)', async () => {
    const caller = person('sales')
    await call('ZI-fpj-cb', caller)
    expect(current.finds.length).toBeGreaterThan(0)
    for (const args of current.finds) {
      expect(args.user).toEqual(caller)
      expect(args.overrideAccess).toBe(false)
    }
    const watchFind = current.finds.find((a) => a.collection === 'watches')!
    expect(watchFind.where).toEqual({ handle: { equals: 'fpj-cb' } })
    expect(watchFind.depth).toBe(1)
    const leadFind = current.finds.find((a) => a.collection === 'leads')!
    expect(leadFind.where).toEqual({ code: { equals: 'ZI-fpj-cb' } })
    expect(leadFind.sort).toBe('-createdAt')
    expect(leadFind.limit).toBeLessThanOrEqual(50)
  })

  it('never returns a name, contact, consent or assignee', async () => {
    const { body } = await call('ZI-SELL-fpj-cb', person('owner'))
    const json = JSON.stringify(body)
    for (const word of ['Test Person', '+91 90000 00000', 'consentAt', 'assignedTo', '"name":"Test', 'contact']) {
      expect(json).not.toContain(word)
    }
    expect((body.clicks as Doc[]).map((c) => Object.keys(c).sort())).toEqual([
      ['country', 'createdAt', 'currency', 'id', 'page', 'type', 'utmSource'],
    ])
    // Nor the watch's owner-only evidence or prices.
    expect(json).not.toContain('percentClaim')
    expect(json).not.toContain('retailPriceUsd')
    expect(json).not.toContain('holdReasons')
  })

  it('ZI-SELL-{handle} shows the watch and only the sell clicks for it', async () => {
    const { response, body } = await call('ZI-SELL-fpj-cb', person('sales'))
    expect(response.status).toBe(200)
    expect(body.kind).toBe('sell')
    expect((body.watch as Doc).handle).toBe('fpj-cb')
    expect((body.clicks as Doc[]).map((c) => c.id)).toEqual([2])
  })

  it('ZI-SELL (no watch) shows the general sell clicks only', async () => {
    const { response, body } = await call('ZI-SELL', person('sales'))
    expect(response.status).toBe(200)
    expect(body.watch).toBeNull()
    expect(body.photos).toEqual([])
    expect((body.clicks as Doc[]).map((c) => c.id)).toEqual([4])
    expect(current.finds.some((a) => a.collection === 'watches')).toBe(false)
  })

  it.each([null, '', 'fpj-cb', 'ZI-FPJ', 'ZI-../users'])('malformed code %j: 400', async (code) => {
    const { response, body } = await call(code, person('sales'))
    expect(response.status).toBe(400)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toEqual({ error: expect.any(String) })
    expect(current.find).not.toHaveBeenCalled()
  })

  it('checks the caller before the code: a signed-out malformed request is 401', async () => {
    expect((await call('nonsense', null)).response.status).toBe(401)
    expect((await call('nonsense', person('editor'))).response.status).toBe(403)
  })

  it('unknown code (no watch, no clicks): 404', async () => {
    const { response, body } = await call('ZI-no-such-watch', person('sales'))
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toEqual({ error: expect.any(String) })
  })
})

describe('lookupLead', () => {
  it('caps the clicks at 50 and says when there are more', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      lead(100 + i, 'ZI-fpj-cb', `2026-11-${String((i % 28) + 1).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00:00.000Z`),
    )
    const fake = fakePayload(person('sales'), many)
    const result = await lookupLead(fake as never, 'ZI-fpj-cb', { user: salesUser, limit: 500 })
    expect(result!.clicks).toHaveLength(50)
    expect(result!.truncated).toBe(true)
    const dates = result!.clicks.map((c) => c.createdAt)
    expect(dates).toEqual([...dates].sort().reverse())
    const small = await lookupLead(fake as never, 'ZI-fpj-cb', { user: salesUser, limit: 5 })
    expect(small!.clicks).toHaveLength(5)
  })

  it('returns null for a malformed code without reading anything', async () => {
    const fake = fakePayload(person('sales'))
    expect(await lookupLead(fake as never, 'nope', { user: salesUser })).toBeNull()
    expect(fake.find).not.toHaveBeenCalled()
  })

  it('a known watch with no clicks yet is still found', async () => {
    const fake = fakePayload(person('sales'), [])
    const result = await lookupLead(fake as never, 'ZI-PHOTO-fpj-cb', { user: salesUser })
    expect(result).toMatchObject({ code: 'ZI-PHOTO-fpj-cb', kind: 'photo', watch: { id: 7 }, clicks: [] })
  })

  it('photos: none until the images table (A-1.7) exists', async () => {
    expect(await listWatchPhotos(fakePayload(null) as never, 7)).toEqual([])
  })
})

describe('requireScreen', () => {
  it.each([
    [null, 'signed-out'],
    [undefined, 'signed-out'],
    [{ role: 'owner' }, 'allowed'],
    [{ role: 'sales' }, 'allowed'],
    [{ role: 'editor' }, 'forbidden'],
    [{ role: 'system' }, 'forbidden'],
    [{ role: 'admin' }, 'forbidden'],
    [{}, 'forbidden'],
  ] as const)('lead:lookup for %j: %s', (user, expected) => {
    expect(requireScreen(user as never, 'lead:lookup')).toBe(expected)
  })

  it('a screen is only for people who sign in to the admin: the importer is refused even what it may do', () => {
    expect(requireScreen({ role: 'system' }, 'catalogue:write')).toBe('forbidden')
    expect(requireScreen({ role: 'editor' }, 'catalogue:write')).toBe('allowed')
  })
})

describe('LeadLookup screen', () => {
  const screenFor = (user: { role: Role } | null) =>
    render(LeadLookup({ initPageResult: { req: { user } } } as never) as ReactElement)

  it('signed out: no form, a message and a link to sign in', () => {
    screenFor(null)
    expect(screen.getByText('You do not have access to this screen.')).toBeTruthy()
    expect(screen.getByRole('link', { name: /sign in/i }).getAttribute('href')).toBe('/admin/login')
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('editor: no form, the message, no sign-in link', () => {
    screenFor({ role: 'editor' })
    expect(screen.getByText('You do not have access to this screen.')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('sales: the lookup form', () => {
    screenFor({ role: 'sales' })
    expect(screen.getByRole('heading', { name: 'Code lookup' })).toBeTruthy()
    expect(screen.getByLabelText('ZI- code')).toBeTruthy()
  })
})

describe('LeadLookupForm', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  const reply = (status: number, body: unknown) =>
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  const submit = (code: string) => {
    fireEvent.change(screen.getByLabelText('ZI- code'), { target: { value: code } })
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }))
  }

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('finds a watch from its code and shows its record, photos and clicks', async () => {
    current = fakePayload(person('sales'))
    const { GET } = await import('@/app/api/lead-lookup/route')
    const answer = await (await GET(new Request('http://localhost/api/lead-lookup?code=ZI-fpj-cb'))).json()
    reply(200, answer)
    render(<LeadLookupForm />)
    submit('  ZI-fpj-cb ')

    const live = await screen.findByTestId('lead-lookup-results')
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(fetchMock).toHaveBeenCalledWith('/api/lead-lookup?code=ZI-fpj-cb', expect.objectContaining({ credentials: 'same-origin' }))
    await within(live).findByText('Chronomètre Bleu')
    expect(within(live).getByText('CB')).toBeTruthy()
    expect(within(live).getByText('F.P. Journe')).toBeTruthy()
    expect(within(live).getByText('draft')).toBeTruthy()
    expect(within(live).getByText('fpj-cb')).toBeTruthy()
    expect(within(live).getByRole('link', { name: /open .* in the admin/i }).getAttribute('href')).toBe(
      '/admin/collections/watches/7',
    )
    expect(within(live).getByText('No photos yet.')).toBeTruthy()
    const table = within(live).getByRole('table', { name: /enquiry clicks/i })
    const rows = within(table).getAllByRole('row')
    expect(rows.map((r) => r.textContent)).toEqual([
      'DateTypePageCountryCurrencyUTM source',
      '2026-12-03 10:00 UTCenquiry/watches/fpj-cbININRinstagram',
      '2026-12-01 10:00 UTCenquiry/watches/fpj-cbININRinstagram',
    ])
  })

  it('ZI-SELL: no watch, the general sell clicks', async () => {
    reply(200, { code: 'ZI-SELL', kind: 'sell-general', watch: null, photos: [], clicks: [], truncated: false })
    render(<LeadLookupForm />)
    submit('ZI-SELL')
    const live = await screen.findByTestId('lead-lookup-results')
    await within(live).findByText(/general sell enquiries/i)
    expect(within(live).getByText('No clicks recorded for this code yet.')).toBeTruthy()
  })

  it.each([
    [404, /no watch or click found for ZI-nope/i],
    [400, /not a ZI- code/i],
    [401, /signed out/i],
    [403, /do not have access/i],
    [500, /lookup failed/i],
  ])('shows an error as text (%i)', async (status, message) => {
    reply(status, { error: 'x' })
    render(<LeadLookupForm />)
    submit('ZI-nope')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(message)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows an error when the network fails', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<LeadLookupForm />)
    submit('ZI-fpj-cb')
    expect((await screen.findByRole('alert')).textContent).toMatch(/lookup failed/i)
  })

  it('an empty box asks for a code and sends nothing', async () => {
    render(<LeadLookupForm />)
    submit('   ')
    expect((await screen.findByRole('alert')).textContent).toMatch(/type a ZI- code/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
