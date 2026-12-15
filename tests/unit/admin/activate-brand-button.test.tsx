// @vitest-environment jsdom
// A-1.14: the Activate brand button on the brand screen. The owner sees how many watches go active and how many stay
// draft with their reasons, a box "include records that were not live on Shopify" (off), and is then asked to confirm.
// Anyone who is not the owner does not see the button at all.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const admin = vi.hoisted(() => ({
  id: 10 as number | string | undefined,
  role: 'owner' as string | null | undefined,
  hasStatusField: true,
  dispatchFields: vi.fn(),
}))

// The real hooks need Payload's admin providers; the ones the button reads are replaced by plain values.
vi.mock('@payloadcms/ui', () => ({
  useDocumentInfo: () => ({ id: admin.id }),
  useAuth: () => ({ user: admin.role === undefined ? null : { id: 1, role: admin.role } }),
  useFormFields: (select: (context: [Record<string, unknown>]) => unknown) =>
    select([admin.hasStatusField ? { status: { value: 'draft' } } : {}]),
  useForm: () => ({ dispatchFields: admin.dispatchFields }),
}))

import ActivateBrandButtonDefault, { ActivateBrandButton, ActivateBrandPanel } from '@/components/admin/ActivateBrandButton'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const previewBody = (counts: Partial<Record<'activate' | 'stayDraft' | 'alreadyActive' | 'archived', number>> = {}, reasons: Record<string, number> = {}, status = 'draft') => ({
  ok: true,
  mode: 'preview',
  brand: { id: 10, handle: 'sample-atelier', status },
  counts: { activate: 12, stayDraft: 3, alreadyActive: 0, archived: 0, ...counts },
  reasons,
})
const confirmBody = (extra: Record<string, unknown> = {}) => ({
  ok: true,
  mode: 'confirm',
  brandActivated: true,
  activated: 12,
  refused: [],
  counts: { activate: 12, stayDraft: 3, alreadyActive: 0, archived: 0 },
  reasons: { 'no source link': 2, 'held for review': 1 },
  ...extra,
})

type Call = { url: string; body: { brandId: unknown; mode: string; includeNotLive?: boolean }; init: RequestInit }
/** A fetch stub that answers by mode and remembers every call. */
function stubFetch(answers: { preview?: () => Response; confirm?: () => Response }) {
  const calls: Call[] = []
  const fetchSpy = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    calls.push({ url, body, init })
    return (body.mode === 'confirm' ? answers.confirm?.() : answers.preview?.()) ?? json(500, { error: 'not stubbed' })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return { calls, fetchSpy }
}

beforeEach(() => {
  admin.id = 10
  admin.role = 'owner'
  admin.hasStatusField = true
  admin.dispatchFields.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('who sees the button', () => {
  it.each(['editor', 'sales', 'system', null, undefined, 'admin'])('the %s role sees nothing, and nothing is requested', (role) => {
    const { fetchSpy } = stubFetch({ preview: () => json(200, previewBody()) })
    const { container } = render(<ActivateBrandPanel brandId={10} role={role as never} />)
    expect(container.innerHTML).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('the owner sees the button on a saved brand', async () => {
    stubFetch({ preview: () => json(200, previewBody()) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    expect(await screen.findByRole('button', { name: /activate brand/i })).toBeTruthy()
  })

  it('the owner of a brand that is not saved yet is asked to save it first', () => {
    const { fetchSpy } = stubFetch({})
    render(<ActivateBrandPanel brandId={undefined} role="owner" />)
    expect(screen.getByText(/save the brand first/i)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('the preview', () => {
  it('asks the endpoint for a preview as soon as it is shown, with the box off, and shows the counts and the reasons', async () => {
    const { calls } = stubFetch({
      preview: () => json(200, previewBody({ activate: 12, stayDraft: 3 }, { 'no source link': 2, 'held for review': 1 })),
    })
    render(<ActivateBrandPanel brandId={10} role="owner" />)

    await screen.findByText(/12 watches will go active/i)
    expect(screen.getByText(/3 watches stay draft/i)).toBeTruthy()
    expect(screen.getByText(/2 have no source link/i)).toBeTruthy()
    expect(screen.getByText(/1 is held for review/i)).toBeTruthy()

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/api/activation')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.credentials).toBe('same-origin')
    expect((calls[0].init.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(calls[0].body).toEqual({ brandId: 10, mode: 'preview', includeNotLive: false })
  })

  it('has the box "include records that were not live on Shopify", off', async () => {
    stubFetch({ preview: () => json(200, previewBody()) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    const box = (await screen.findByRole('checkbox', { name: /include records that were not live on shopify/i })) as HTMLInputElement
    expect(box.checked).toBe(false)
  })

  it('previews again, with the box on, when the owner ticks it, and shows the new counts', async () => {
    const { calls } = stubFetch({
      preview: (() => {
        let n = 0
        return () => json(200, previewBody(n++ === 0 ? { activate: 12, stayDraft: 3 } : { activate: 15, stayDraft: 0 }))
      })(),
    })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await screen.findByText(/12 watches will go active/i)
    fireEvent.click(screen.getByRole('checkbox', { name: /not live on shopify/i }))
    await screen.findByText(/15 watches will go active/i)
    expect(calls.map((c) => c.body.includeNotLive)).toEqual([false, true])
    expect(calls.every((c) => c.body.mode === 'preview')).toBe(true)
  })

  it('keeps the old counts but waits to confirm while the new preview is on its way', async () => {
    let finish: (response: Response) => void = () => undefined
    let n = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (n++ === 0 ? json(200, previewBody({ activate: 12 })) : new Promise<Response>((resolve) => { finish = resolve }))),
    )
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await screen.findByText(/12 watches will go active/i)
    fireEvent.click(screen.getByRole('checkbox', { name: /not live on shopify/i }))
    expect(screen.getByText(/12 watches will go active/i)).toBeTruthy()
    expect((screen.getByRole('button', { name: /activate brand/i }) as HTMLButtonElement).disabled).toBe(true)
    finish(json(200, previewBody({ activate: 15 })))
    await screen.findByText(/15 watches will go active/i)
    expect((screen.getByRole('button', { name: /activate brand/i }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('uses singular words for one watch', async () => {
    stubFetch({ preview: () => json(200, previewBody({ activate: 1, stayDraft: 1 }, { 'excluded brand': 1 })) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await screen.findByText(/1 watch will go active/i)
    expect(screen.getByText(/1 watch stays draft/i)).toBeTruthy()
  })

  it('says there is nothing left when the brand and every watch are already active, and offers no button', async () => {
    stubFetch({ preview: () => json(200, previewBody({ activate: 0, stayDraft: 0, alreadyActive: 12 }, {}, 'active')) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await screen.findByText(/nothing left to activate/i)
    expect(screen.queryByRole('button', { name: /activate brand/i })).toBeNull()
  })

  it('shows the message and no button for an excluded brand (409)', async () => {
    stubFetch({ preview: () => json(409, { error: 'This brand is excluded and cannot be activated.' }) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/excluded/i))
    expect(screen.queryByRole('button', { name: /activate brand/i })).toBeNull()
  })

  it('shows a plain message when the endpoint cannot be reached, and nothing from the error itself', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connect ECONNREFUSED 10.0.0.5:3000') }))
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).not.toContain('10.0.0.5')
  })

  it('does not show a reply that is not what the endpoint sends', async () => {
    stubFetch({ preview: () => json(200, { ok: true, mode: 'preview', counts: 'many' }) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.queryByText(/will go active/i)).toBeNull()
  })
})

describe('confirming', () => {
  const ready = async () => {
    const stub = stubFetch({
      preview: () => json(200, previewBody({ activate: 12, stayDraft: 3 }, { 'no source link': 2, 'held for review': 1 })),
      confirm: () => json(200, confirmBody()),
    })
    const view = render(<ActivateBrandPanel brandId={10} role="owner" />)
    await screen.findByText(/12 watches will go active/i)
    return { ...stub, ...view }
  }

  it('asks the owner to confirm first, and sends nothing until they do', async () => {
    const { calls } = await ready()
    fireEvent.click(screen.getByRole('button', { name: /activate brand/i }))
    expect(screen.getByText(/12 watches will go public/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /yes, activate/i })).toBeTruthy()
    expect(calls.filter((c) => c.body.mode === 'confirm')).toHaveLength(0)
  })

  it('goes back to the preview when the owner cancels', async () => {
    const { calls } = await ready()
    fireEvent.click(screen.getByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.getByRole('button', { name: /activate brand/i })).toBeTruthy()
    expect(calls.filter((c) => c.body.mode === 'confirm')).toHaveLength(0)
  })

  it('sends the confirm with the box as the owner last saw it, then says how many were activated', async () => {
    const { calls } = await ready()
    fireEvent.click(screen.getByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))

    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/12 watches activated/i))
    const confirms = calls.filter((c) => c.body.mode === 'confirm')
    expect(confirms).toHaveLength(1)
    expect(confirms[0].body).toEqual({ brandId: 10, mode: 'confirm', includeNotLive: false })
    expect(screen.queryByRole('button', { name: /activate brand/i })).toBeNull()
  })

  it('sends includeNotLive true when the box was ticked', async () => {
    const { calls } = await ready()
    fireEvent.click(screen.getByRole('checkbox', { name: /not live on shopify/i }))
    await waitFor(() => expect(calls.filter((c) => c.body.mode === 'preview')).toHaveLength(2))
    await screen.findByRole('button', { name: /activate brand/i })
    fireEvent.click(screen.getByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(calls.some((c) => c.body.mode === 'confirm')).toBe(true))
    expect(calls.find((c) => c.body.mode === 'confirm')?.body.includeNotLive).toBe(true)
  })

  it('cannot be confirmed twice while the request is on its way', async () => {
    let finish: (response: Response) => void = () => undefined
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const mode = JSON.parse(init.body as string).mode as string
        calls.push(mode)
        if (mode === 'preview') return json(200, previewBody())
        return new Promise<Response>((resolve) => { finish = resolve })
      }),
    )
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect((screen.getByRole('button', { name: /activating/i }) as HTMLButtonElement).disabled).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: /activating/i }))
    expect(calls.filter((mode) => mode === 'confirm')).toHaveLength(1)
    finish(json(200, confirmBody()))
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
  })

  it('cannot change the box while the confirm is on its way (a late preview would cover the result)', async () => {
    let finish: (response: Response) => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) =>
        JSON.parse(init.body as string).mode === 'preview' ? json(200, previewBody()) : new Promise<Response>((resolve) => { finish = resolve }),
      ),
    )
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /activating/i })).toBeTruthy())
    expect((screen.getByRole('checkbox', { name: /not live on shopify/i }) as HTMLInputElement).disabled).toBe(true)
    finish(json(200, confirmBody()))
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
  })

  it('lists a watch a save rule refused, with the rule\'s words, and says the rest were activated', async () => {
    stubFetch({
      preview: () => json(200, previewBody()),
      confirm: () => json(200, confirmBody({ activated: 10, refused: [{ id: 41, message: 'Needs an estimate.' }, { id: 42, message: 'Needs an estimate.' }] })),
    })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/10 watches activated/i))
    expect(screen.getByText(/2 watches were refused by a save rule/i)).toBeTruthy()
    expect(screen.getAllByText(/needs an estimate/i).length).toBeGreaterThan(0)
  })

  it.each([
    [403, { error: 'Only the owner can activate a brand.' }, /only the owner/i],
    [422, { error: 'The brand needs a description first.' }, /needs a description/i],
    [500, { error: 'The activation stopped part of the way: 4 watches are active and 8 are left. Press Activate again to finish.' }, /press activate again/i],
  ])('shows the endpoint message for a %s and leaves the button ready to try again', async (status, body, expected) => {
    stubFetch({ preview: () => json(200, previewBody()), confirm: () => json(status, body) })
    render(<ActivateBrandPanel brandId={10} role="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(expected))
    expect(screen.getByRole('button', { name: /activate brand/i })).toBeTruthy()
  })

  it('tells the form the brand is active, so a later Save cannot put "draft" back', async () => {
    stubFetch({ preview: () => json(200, previewBody()), confirm: () => json(200, confirmBody()) })
    render(<ActivateBrandButton />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(admin.dispatchFields).toHaveBeenCalledOnce())
    expect(admin.dispatchFields).toHaveBeenCalledWith({ type: 'UPDATE', path: 'status', value: 'active' })
  })

  it('does not touch a form that has no status field', async () => {
    admin.hasStatusField = false
    stubFetch({ preview: () => json(200, previewBody()), confirm: () => json(200, confirmBody()) })
    render(<ActivateBrandButton />)
    fireEvent.click(await screen.findByRole('button', { name: /activate brand/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, activate/i }))
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
    expect(admin.dispatchFields).not.toHaveBeenCalled()
  })
})

describe('ActivateBrandButton (the file the admin registers)', () => {
  it('is the default export too, and takes no props', () => {
    expect(ActivateBrandButtonDefault).toBe(ActivateBrandButton)
    expect(ActivateBrandButton.length).toBe(0)
  })

  it('reads the open brand and the signed-in user from the admin', async () => {
    admin.id = 7
    const { calls } = stubFetch({ preview: () => json(200, previewBody()) })
    render(<ActivateBrandButton />)
    await screen.findByRole('button', { name: /activate brand/i })
    expect(calls[0].body.brandId).toBe(7)
  })

  it.each(['editor', 'sales', 'system'])('is hidden for the %s role', (role) => {
    admin.role = role
    const { fetchSpy } = stubFetch({ preview: () => json(200, previewBody()) })
    const { container } = render(<ActivateBrandButton />)
    expect(container.innerHTML).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('is hidden when nobody is signed in', () => {
    admin.role = undefined
    const { container } = render(<ActivateBrandButton />)
    expect(container.innerHTML).toBe('')
  })
})
