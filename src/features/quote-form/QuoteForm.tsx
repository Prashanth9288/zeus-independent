'use client'

import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'

import { CONSENT_TEXT } from './consent'
import { COUNTRY_CODES } from '../../domain/rules/country-codes'

// B-6.12 (LEAD-4): the optional quote form for a visitor who does not use WhatsApp. Exactly five fields (name, country,
// WhatsApp, email, the consent box) and the watch it was opened from; nothing is sent until the consent box is ticked.
// The server checks everything again (src/server/leads/quote-lead.ts): this form only saves the visitor a round trip.
// Design-system classes only (zi-...), no stylesheet (section 4.6).

const PROXY_PREFIX = '/apps/zi'

/** Through the Shopify App Proxy on zeuskicks.com (/apps/zi/...), straight to /api on the app's own address. */
export function quoteEndpoint(pathname: string): string {
  const proxied = pathname === PROXY_PREFIX || pathname.startsWith(`${PROXY_PREFIX}/`)
  return `${proxied ? PROXY_PREFIX : ''}/api/quote-lead`
}

type Status =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'error'; message: string }

const MESSAGES: Record<number, string> = {
  404: 'The quote form is not open yet. Please use WhatsApp for now.',
  429: 'Too many requests from this connection. Please try again in a few minutes.',
}

/** The countries as { code, name } in the visitor's language, sorted by name; the code itself if a name is missing. */
function countryOptions(): { code: string; name: string }[] {
  let names: Intl.DisplayNames | undefined
  try {
    names = new Intl.DisplayNames(undefined, { type: 'region' })
  } catch {
    names = undefined
  }
  return COUNTRY_CODES.map((code) => ({ code, name: names?.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name))
}

export function QuoteForm({ watch, id }: { watch: string; id?: string }) {
  const base = useId()
  const field = (name: string) => `${base}-${name}`
  const countries = useMemo(() => countryOptions(), [])
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const thanks = useRef<HTMLParagraphElement>(null)
  // The form (and the button that had the focus) is replaced by the thank-you, so the focus moves there.
  useEffect(() => {
    if (status.kind === 'sent') thanks.current?.focus()
  }, [status.kind])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    const body = {
      name: text('name'),
      country: text('country'),
      whatsapp: text('whatsapp'),
      email: text('email'),
      consent: form.get('consent') === 'on',
      watch,
    }
    if (!body.consent) return setStatus({ kind: 'error', message: 'Please tick the consent box to send your request.' })
    if (body.name === '') return setStatus({ kind: 'error', message: 'Please enter your name.' })
    if (body.whatsapp === '' && body.email === '')
      return setStatus({ kind: 'error', message: 'Please enter a WhatsApp number or an email so we can answer.' })
    if (body.whatsapp !== '' && !body.whatsapp.startsWith('+'))
      return setStatus({ kind: 'error', message: 'Please start the WhatsApp number with + and its country code, such as +971.' })

    setStatus({ kind: 'sending' })
    try {
      const response = await fetch(quoteEndpoint(window.location.pathname), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (response.ok) return setStatus({ kind: 'sent' })
      let message = MESSAGES[response.status]
      if (!message && response.status === 400) {
        const answer = (await response.json().catch(() => ({}))) as { error?: unknown }
        message = typeof answer.error === 'string' ? `Please check the form: ${answer.error}.` : ''
      }
      setStatus({ kind: 'error', message: message || 'Your request could not be sent. Please try WhatsApp instead.' })
    } catch {
      setStatus({ kind: 'error', message: 'Your request could not be sent. Please try WhatsApp instead.' })
    }
  }

  if (status.kind === 'sent')
    return (
      <p id={id} ref={thanks} tabIndex={-1} className="zi-text" role="status">
        Thank you. We have your request and will answer you soon.
      </p>
    )

  return (
    <form id={id} className="zi-stack" onSubmit={submit} noValidate aria-label="Quote request">
      <label htmlFor={field('name')} className="zi-text">
        Name
      </label>
      <input id={field('name')} name="name" type="text" autoComplete="name" maxLength={100} required />

      <label htmlFor={field('country')} className="zi-text">
        Country
      </label>
      <select id={field('country')} name="country" defaultValue="" autoComplete="country">
        <option value="">Choose a country</option>
        {countries.map((country) => (
          <option key={country.code} value={country.code}>
            {country.name}
          </option>
        ))}
      </select>

      <label htmlFor={field('whatsapp')} className="zi-text">
        WhatsApp number, starting with + and the country code
      </label>
      <input id={field('whatsapp')} name="whatsapp" type="tel" autoComplete="tel" inputMode="tel" maxLength={40} />

      <label htmlFor={field('email')} className="zi-text">
        Email
      </label>
      <input id={field('email')} name="email" type="email" autoComplete="email" maxLength={254} />

      <div>
        <input id={field('consent')} name="consent" type="checkbox" required />{' '}
        <label htmlFor={field('consent')} className="zi-text">
          {CONSENT_TEXT}
        </label>
      </div>

      <button type="submit" className="zi-button zi-button-primary" disabled={status.kind === 'sending'}>
        {status.kind === 'sending' ? 'Sending…' : 'Send quote request'}
      </button>
      <p className="zi-text-muted" role="status" aria-live="polite">
        {status.kind === 'error' ? status.message : ''}
      </p>
    </form>
  )
}
