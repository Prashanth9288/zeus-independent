// @vitest-environment jsdom
// A-2.7: the upload panel on the photo screen. A file or an address goes to the upload endpoint with the alt text, credit
// and source already typed on the screen; the link that comes back is put into the form, and Save keeps it.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const admin = vi.hoisted(() => ({
  fields: {} as Record<string, unknown>,
  dispatchFields: vi.fn(),
  setModified: vi.fn(),
}))

// The real hooks need Payload's admin providers; the panel reads plain values from the form instead.
vi.mock('@payloadcms/ui', () => ({
  useFormFields: (select: (context: [Record<string, { value: unknown }>]) => unknown) =>
    select([Object.fromEntries(Object.entries(admin.fields).map(([name, value]) => [name, { value }]))]),
  useForm: () => ({ dispatchFields: admin.dispatchFields, setModified: admin.setModified }),
}))

import PhotoUploaderDefault, { PhotoUploader } from '@/components/admin/PhotoUploader'
import { MAX_UPLOAD_BYTES } from '@/server/photos/upload-limit'

const LINK = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/new.jpg?v=1'
const OLD_LINK = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/old.jpg?v=1'
const ADDRESS = 'https://example.com/pictures/sample-watch.jpg'

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ok = () => reply(200, { ok: true, url: LINK })

const picture = (size = 64) => new File([new Uint8Array(size)], 'watch.jpg', { type: 'image/jpeg' })

const fileBox = () => screen.getByLabelText(/picture file/i) as HTMLInputElement
const addressBox = () => screen.getByLabelText(/picture address/i) as HTMLInputElement
const uploadButton = () => screen.getByRole('button', { name: /upload|uploading/i }) as HTMLButtonElement
const chooseFile = (file: File = picture()) => fireEvent.change(fileBox(), { target: { files: [file] } })
const typeAddress = (value: string = ADDRESS) => fireEvent.change(addressBox(), { target: { value } })

function stubFetch(answer: () => Response | Promise<Response> = ok) {
  const spy = vi.fn(async (_url: string, _init?: RequestInit) => answer())
  vi.stubGlobal('fetch', spy)
  return spy
}

beforeEach(() => {
  admin.fields = {
    brand: 3,
    url: '',
    alt: 'Sample watch, front',
    credit: 'Sample Brand archive',
    sourceUrl: 'https://example.com/press',
    permission: 'not_cleared',
  }
  admin.dispatchFields.mockReset()
  admin.setModified.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the upload panel', () => {
  it('is the component the admin registers, with a default and a named export', () => {
    expect(PhotoUploaderDefault).toBe(PhotoUploader)
  })

  it('offers a file, an address and one Upload button', () => {
    render(<PhotoUploader />)
    expect(fileBox().type).toBe('file')
    expect(fileBox().accept).toContain('image/jpeg')
    expect(addressBox()).toBeTruthy()
    expect(uploadButton().type).toBe('button')
  })

  it('offers nothing for a photo that was taken down: a new picture is a new record', () => {
    admin.fields.permission = 'removed_on_request'
    render(<PhotoUploader />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/taken down.*add a new photo/i)).toBeTruthy()
  })

  it('sends a file with the brand, alt text, credit and source from the screen, with the login cookie', async () => {
    const spy = stubFetch()
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())

    await waitFor(() => expect(spy).toHaveBeenCalledOnce())
    const [address, init] = spy.mock.calls[0]
    expect(address).toBe('/api/photos/upload')
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' })
    expect(init?.headers).toBeUndefined() // the browser writes the multipart content type itself
    const sent = init?.body as FormData
    expect(Object.fromEntries([...sent.entries()].filter(([name]) => name !== 'file'))).toEqual({
      brandId: '3',
      alt: 'Sample watch, front',
      credit: 'Sample Brand archive',
      sourceUrl: 'https://example.com/press',
    })
    expect((sent.get('file') as File).name).toBe('watch.jpg')
  })

  it('sends an address instead, when an address is typed', async () => {
    const spy = stubFetch()
    render(<PhotoUploader />)
    typeAddress(`  ${ADDRESS}  `)
    fireEvent.click(uploadButton())

    await waitFor(() => expect(spy).toHaveBeenCalledOnce())
    const sent = spy.mock.calls[0][1]?.body as FormData
    expect(sent.get('address')).toBe(ADDRESS)
    expect(sent.get('file')).toBeNull()
  })

  it('puts the link into the form, marks it changed, and asks for Save', async () => {
    stubFetch()
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())

    expect((await screen.findByRole('status')).textContent).toMatch(/press save/i)
    expect(admin.dispatchFields.mock.calls).toEqual([[{ type: 'UPDATE', path: 'url', value: LINK }]])
    expect(admin.setModified).toHaveBeenCalledWith(true)
  })

  it('sets the permission back to not cleared when it replaces a picture, and says so', async () => {
    admin.fields.url = OLD_LINK
    admin.fields.permission = 'cleared'
    stubFetch()
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())

    expect((await screen.findByRole('status')).textContent).toMatch(/not cleared/i)
    expect(admin.dispatchFields.mock.calls).toEqual([
      [{ type: 'UPDATE', path: 'url', value: LINK }],
      [{ type: 'UPDATE', path: 'permission', value: 'not_cleared' }],
    ])
  })

  it.each([
    ['brand', { brand: undefined }],
    ['alt text', { alt: '' }],
    ['credit', { credit: '  ' }],
    ['source', { sourceUrl: undefined }],
  ])('asks for the %s first, and sends nothing', (_name, missing) => {
    Object.assign(admin.fields, missing)
    const spy = stubFetch()
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())
    expect(screen.getByRole('alert').textContent).toMatch(/fill in the brand, alt text, credit and source/i)
    expect(spy).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing is chosen', () => {}, /choose a file or type an address/i],
    ['both are given', () => { chooseFile(); typeAddress() }, /not both/i],
    ['the file is over the limit', () => chooseFile(picture(MAX_UPLOAD_BYTES + 1)), /9 MB/],
  ])('sends nothing when %s', (_name, arrange, message) => {
    const spy = stubFetch()
    render(<PhotoUploader />)
    arrange()
    fireEvent.click(uploadButton())
    expect(screen.getByRole('alert').textContent).toMatch(message)
    expect(spy).not.toHaveBeenCalled()
  })

  it('uploads on Enter in the address box, without saving the form around it', async () => {
    const spy = stubFetch()
    const submitted = vi.fn((event: React.FormEvent) => event.preventDefault())
    render(
      <form onSubmit={submitted}>
        <PhotoUploader />
      </form>,
    )
    typeAddress()
    // fireEvent returns false when the event's default action was prevented.
    expect(fireEvent.keyDown(addressBox(), { key: 'Enter' })).toBe(false)
    await waitFor(() => expect(spy).toHaveBeenCalledOnce())
    expect(submitted).not.toHaveBeenCalled()
  })

  it('cannot be pressed twice while it is working', async () => {
    let finish: (response: Response) => void = () => {}
    const spy = stubFetch(() => new Promise<Response>((resolve) => (finish = resolve)))
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())
    expect(uploadButton().disabled).toBe(true)
    fireEvent.click(uploadButton())
    expect(spy).toHaveBeenCalledOnce()
    finish(ok())
    await screen.findByRole('status')
  })

  it.each([400, 401, 403, 404, 413, 415, 422, 502, 503])('shows the endpoint\'s own message for %s, and changes nothing', async (status) => {
    stubFetch(() => reply(status, { error: 'A reason from the server.' }))
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())
    expect((await screen.findByRole('alert')).textContent).toBe('A reason from the server.')
    expect(admin.dispatchFields).not.toHaveBeenCalled()
  })

  it.each([
    ['the server breaks', () => reply(500, { error: 'internal detail' })],
    ['the answer has no link', () => reply(200, { ok: true })],
    ['the request fails', () => Promise.reject(new Error('internal detail'))],
  ])('shows a plain message when %s', async (_name, answer) => {
    stubFetch(answer as () => Response | Promise<Response>)
    render(<PhotoUploader />)
    chooseFile()
    fireEvent.click(uploadButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/could not be uploaded/i)
    expect(alert.textContent).not.toContain('internal detail')
    expect(admin.dispatchFields).not.toHaveBeenCalled()
  })
})
