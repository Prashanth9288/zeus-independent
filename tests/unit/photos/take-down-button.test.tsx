// @vitest-environment jsdom
// A-1.8: the Take down button on the photo screen. It calls the take-down endpoint and shows the result; the click
// hides the photo at once and the record stays. (The click-through in the real admin is Person B's, in B-1.9.)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const admin = vi.hoisted(() => ({
  id: 5 as number | string | undefined,
  permission: 'public_credited' as string | undefined,
  dispatchFields: vi.fn(),
}))

// The real hooks need Payload's admin providers; the two the button reads are replaced by plain values.
vi.mock('@payloadcms/ui', () => ({
  useDocumentInfo: () => ({ id: admin.id }),
  useFormFields: (select: (context: [Record<string, { value: unknown }>]) => unknown) =>
    select([{ permission: { value: admin.permission } }]),
  useForm: () => ({ dispatchFields: admin.dispatchFields }),
}))

import TakeDownButtonDefault, { TakeDownButton, TakeDownPanel } from '@/components/admin/TakeDownButton'

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  admin.id = 5
  admin.permission = 'public_credited'
  admin.dispatchFields.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('TakeDownPanel', () => {
  it('shows one Take down button for a photo that is saved and not yet taken down', () => {
    render(<TakeDownPanel photoId={5} permission="cleared" />)
    expect(screen.getByRole('button', { name: /take down photo/i })).toBeTruthy()
  })

  it('asks the editor to save a new photo first, and offers no button', () => {
    render(<TakeDownPanel photoId={undefined} permission="not_cleared" />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/save the photo first/i)).toBeTruthy()
  })

  it('says a photo is already taken down, keeps the record, and offers no button', () => {
    render(<TakeDownPanel photoId={5} permission="removed_on_request" />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/already taken down/i)).toBeTruthy()
  })

  it('sends the photo number to the endpoint as JSON from this site, with the login cookie, then says it is done', async () => {
    const fetchSpy = vi.fn(async () => reply(200, { ok: true, status: 'removed' }))
    vi.stubGlobal('fetch', fetchSpy)
    const onTakenDown = vi.fn()
    render(<TakeDownPanel photoId={5} permission="public_credited" onTakenDown={onTakenDown} />)

    fireEvent.click(screen.getByRole('button', { name: /take down photo/i }))

    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/taken down/i))
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/photos/take-down')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({ photoId: 5 })
    expect(onTakenDown).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/record is kept/i)
  })

  it('cannot be clicked twice while the request is on its way', async () => {
    let finish: (response: Response) => void = () => undefined
    const fetchSpy = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve }))
    vi.stubGlobal('fetch', fetchSpy)
    render(<TakeDownPanel photoId={5} permission="cleared" />)
    const button = screen.getByRole('button', { name: /take down photo/i }) as HTMLButtonElement
    fireEvent.click(button)
    await waitFor(() => expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true))
    fireEvent.click(screen.getByRole('button'))
    expect(fetchSpy).toHaveBeenCalledOnce()
    finish(reply(200, { ok: true, status: 'removed' }))
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull())
  })

  it.each([
    [401, { error: 'Sign in to take a photo down.' }, /sign in/i],
    [403, { error: 'Only an owner or an editor can take a photo down.' }, /only an owner or an editor/i],
    [404, { error: 'There is no photo with that number.' }, /no photo/i],
  ])('shows the endpoint message for a %s and leaves the button ready to try again', async (status, body, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(status, body)))
    const onTakenDown = vi.fn()
    render(<TakeDownPanel photoId={5} permission="cleared" onTakenDown={onTakenDown} />)
    fireEvent.click(screen.getByRole('button', { name: /take down photo/i }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(expected))
    expect(onTakenDown).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: /take down photo/i }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows a plain message when the endpoint cannot be reached, and nothing from the error itself', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connect ECONNREFUSED 10.0.0.5:3000') }))
    render(<TakeDownPanel photoId={5} permission="cleared" />)
    fireEvent.click(screen.getByRole('button', { name: /take down photo/i }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).not.toContain('10.0.0.5')
    expect(screen.getByRole('alert').textContent).toMatch(/try again/i)
  })

  it('shows a plain message when the reply is not what the endpoint sends', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })))
    render(<TakeDownPanel photoId={5} permission="cleared" />)
    fireEvent.click(screen.getByRole('button', { name: /take down photo/i }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/try again/i))
    expect(screen.getByRole('alert').textContent).not.toContain('Bad gateway')
  })
})

describe('TakeDownButton (the file the admin registers)', () => {
  it('is the default export too, and takes no props', () => {
    expect(TakeDownButtonDefault).toBe(TakeDownButton)
    expect(TakeDownButton.length).toBe(0)
  })

  it('reads the open photo and its permission from the admin form', () => {
    admin.id = 8
    admin.permission = 'cleared'
    render(<TakeDownButton />)
    expect(screen.getByRole('button', { name: /take down photo/i })).toBeTruthy()
  })

  it('shows no button on a photo that is already taken down', () => {
    admin.permission = 'removed_on_request'
    render(<TakeDownButton />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('after a take-down, sets the form to removed_on_request, so a later Save cannot put the old permission back', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { ok: true, status: 'removed' })))
    render(<TakeDownButton />)
    fireEvent.click(screen.getByRole('button', { name: /take down photo/i }))
    await waitFor(() => expect(admin.dispatchFields).toHaveBeenCalledOnce())
    expect(admin.dispatchFields).toHaveBeenCalledWith({ type: 'UPDATE', path: 'permission', value: 'removed_on_request' })
  })
})
