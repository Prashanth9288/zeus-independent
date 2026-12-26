'use client'

import { type FormEvent, useEffect, useId, useRef, useState } from 'react'

import { ALERT_CONSENT_TEXT } from './consent'

// B-6.6 (PUB-15): save this watch and get an email when its market note changes. Exactly an email and the consent box,
// and the watch it was opened from; nothing is sent until the box is ticked. The server checks everything again
// (src/server/alerts/save-alert.ts) and sends a confirmation link: no alert goes out before the visitor clicks it.
// Design-system classes only (zi-...), no stylesheet (section 4.6).

const PROXY_PREFIX = '/apps/zi'

/** Through the Shopify App Proxy on zeuskicks.com (/apps/zi/...), straight to /api on the app's own address. */
export function saveAlertEndpoint(pathname: string): string {
  const proxied = pathname === PROXY_PREFIX || pathname.startsWith(`${PROXY_PREFIX}/`)
  return `${proxied ? PROXY_PREFIX : ''}/api/save-alert`
}

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; message: string }

const MESSAGES: Record<number, string> = {
  404: 'Market-note alerts are not open yet.',
  429: 'Too many requests from this connection. Please try again in a few minutes.',
}
const FAILED = 'Your alert could not be saved. Please try again later.'

export function SaveAlertForm({ watch, id }: { watch: string; id?: string }) {
  const base = useId()
  const field = (name: string) => `${base}-${name}`
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const thanks = useRef<HTMLParagraphElement>(null)
  // The form (and the button that had the focus) is replaced by the thank-you, so the focus moves there.
  useEffect(() => {
    if (status.kind === 'sent') thanks.current?.focus()
  }, [status.kind])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { email: String(form.get('email') ?? '').trim(), consent: form.get('consent') === 'on', watch }
    if (!body.consent) return setStatus({ kind: 'error', message: 'Please tick the consent box to save your alert.' })
    if (body.email === '') return setStatus({ kind: 'error', message: 'Please enter your email.' })

    setStatus({ kind: 'sending' })
    try {
      const response = await fetch(saveAlertEndpoint(window.location.pathname), {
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
      setStatus({ kind: 'error', message: message || FAILED })
    } catch {
      setStatus({ kind: 'error', message: FAILED })
    }
  }

  if (status.kind === 'sent')
    return (
      <p id={id} ref={thanks} tabIndex={-1} className="zi-text" role="status">
        Thank you. Please check your email and click the link to confirm your alert.
      </p>
    )

  return (
    <form id={id} className="zi-stack" onSubmit={submit} noValidate aria-label="Market-note alert">
      <label htmlFor={field('email')} className="zi-text">
        Email
      </label>
      <input id={field('email')} name="email" type="email" autoComplete="email" maxLength={254} required />

      <div>
        <input id={field('consent')} name="consent" type="checkbox" required />{' '}
        <label htmlFor={field('consent')} className="zi-text">
          {ALERT_CONSENT_TEXT}
        </label>
      </div>

      <button type="submit" className="zi-button zi-button-primary" disabled={status.kind === 'sending'}>
        {status.kind === 'sending' ? 'Saving…' : 'Save and alert me'}
      </button>
      <p className="zi-text-muted" role="status" aria-live="polite">
        {status.kind === 'error' ? status.message : ''}
      </p>
    </form>
  )
}
