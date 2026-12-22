// @vitest-environment jsdom
// B-6.12 (LEAD-4): the optional quote form beside the WhatsApp buttons. It opens from our own QuoteButton (so no page
// changes), only while the owner has switched it on (AP-40); it has exactly name, country, WhatsApp, email and the
// consent box; it sends nothing until the box is ticked; the consent text is a clearly marked placeholder until
// counsel answers (AP-25). Made-up test contacts only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnquiryWatch } from '@/domain/whatsapp/links'
import { EnquiryButtons, QuoteButton } from '@/features/enquiry'
import { CONSENT_TEXT, CONSENT_WORDING_VERSION, QuoteForm, quoteEndpoint } from '@/features/quote-form'
import { COUNTRY_CODES } from '@/domain/rules/country-codes'

const watch: EnquiryWatch = { handle: 'fpj-cb', brandHandle: 'f-p-journe', brandName: 'F.P. Journe', reference: 'CB', title: 'Chronomètre Bleu' }

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(null, { status: 201 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const send = () => fireEvent.click(screen.getByRole('button', { name: /send quote request/i }))

describe('the opener inside our enquiry blocks', () => {
  it('stays hidden while the quote form is switched off', () => {
    render(<EnquiryButtons watch={watch} />)
    expect(screen.queryByRole('button', { name: /send a quote request/i })).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })

  it('appears beside Get a quote once switched on, and opens the form in place', () => {
    vi.stubEnv('ZI_QUOTE_FORM', 'on')
    render(<QuoteButton watch={watch} />)
    expect(screen.getByRole('link', { name: /get a quote/i })).toBeTruthy()
    const opener = screen.getByRole('button', { name: /send a quote request/i })
    expect(opener.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('form', { name: /quote request/i })).toBeNull()
    fireEvent.click(opener)
    expect(opener.getAttribute('aria-expanded')).toBe('true')
    const form = screen.getByRole('form', { name: /quote request/i })
    expect(opener.getAttribute('aria-controls')).toBe(form.id)
  })

  it('shows once in EnquiryButtons (which holds the quote button)', () => {
    vi.stubEnv('ZI_QUOTE_FORM', 'on')
    render(<EnquiryButtons watch={watch} />)
    expect(screen.getAllByRole('button', { name: /send a quote request/i })).toHaveLength(1)
  })
})

describe('QuoteForm', () => {
  it('has exactly the five fields, and the consent text is a marked placeholder', () => {
    const { container } = render(<QuoteForm watch="fpj-cb" />)
    const names = [...container.querySelectorAll('input, select, textarea')].map((el) => el.getAttribute('name'))
    expect(names).toEqual(['name', 'country', 'whatsapp', 'email', 'consent'])
    expect(CONSENT_TEXT).toMatch(/^PLACEHOLDER/)
    expect(CONSENT_WORDING_VERSION).toMatch(/^placeholder/)
    expect(screen.getByLabelText(/PLACEHOLDER/)).toBeTruthy()
    const options = [...container.querySelectorAll('select option')].map((el) => el.getAttribute('value'))
    expect(options.slice(1).sort()).toEqual([...COUNTRY_CODES].sort())
  })

  it('sends nothing until the consent box is ticked', async () => {
    render(<QuoteForm watch="fpj-cb" />)
    fill(/^name/i, 'Test Visitor')
    fill(/^email/i, 'visitor@example.test')
    send()
    expect(await screen.findByText(/tick the consent box/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks for a WhatsApp number in the international form, starting with +', async () => {
    render(<QuoteForm watch="fpj-cb" />)
    expect(screen.getByLabelText(/^whatsapp/i).closest('form')).toBeTruthy()
    expect(screen.getByText(/starting with \+/i)).toBeTruthy()
    fill(/^name/i, 'Test Visitor')
    fill(/^whatsapp/i, '00971 50 123 4567')
    fireEvent.click(screen.getByRole('checkbox'))
    send()
    expect(await screen.findByText(/start the whatsapp number with \+/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('moves the keyboard focus to the thank-you once the request is sent', async () => {
    render(<QuoteForm watch="fpj-cb" />)
    fill(/^name/i, 'Test Visitor')
    fill(/^email/i, 'visitor@example.test')
    fireEvent.click(screen.getByRole('checkbox'))
    send()
    const thanks = await screen.findByText(/thank you/i)
    await waitFor(() => expect(document.activeElement).toBe(thanks))
  })

  it('needs a WhatsApp number or an email', async () => {
    render(<QuoteForm watch="fpj-cb" />)
    fill(/^name/i, 'Test Visitor')
    fireEvent.click(screen.getByRole('checkbox'))
    send()
    expect(await screen.findByText(/whatsapp number or an email/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts exactly the fields and the watch, as JSON with the form header, then thanks the visitor', async () => {
    render(<QuoteForm watch="fpj-cb" />)
    fill(/^name/i, 'Test Visitor')
    fireEvent.change(screen.getByLabelText(/^country/i), { target: { value: 'AE' } })
    fill(/^whatsapp/i, '+1 555 010 0123')
    fill(/^email/i, 'visitor@example.test')
    fireEvent.click(screen.getByRole('checkbox'))
    send()
    expect(await screen.findByText(/thank you/i)).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/quote-lead')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Test Visitor',
      country: 'AE',
      whatsapp: '+1 555 010 0123',
      email: 'visitor@example.test',
      consent: true,
      watch: 'fpj-cb',
    })
  })

  it('tells the visitor when the server refuses, without losing what they typed', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'email is not an email address' }), { status: 400 }))
    render(<QuoteForm watch="fpj-cb" />)
    fill(/^name/i, 'Test Visitor')
    fill(/^email/i, 'visitor@example.test')
    fireEvent.click(screen.getByRole('checkbox'))
    send()
    expect(await screen.findByText(/email is not an email address/i)).toBeTruthy()
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe('Test Visitor')
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }))
    send()
    await waitFor(() => expect(screen.getByText(/too many requests/i)).toBeTruthy())
  })

  it('goes through the App Proxy on zeuskicks.com', () => {
    expect(quoteEndpoint('/apps/zi/watches/fpj-cb')).toBe('/apps/zi/api/quote-lead')
    expect(quoteEndpoint('/watches/fpj-cb')).toBe('/api/quote-lead')
    expect(quoteEndpoint('/apps/zipper')).toBe('/api/quote-lead')
  })
})
