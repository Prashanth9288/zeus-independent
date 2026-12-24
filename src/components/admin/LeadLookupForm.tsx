'use client'

import Link from 'next/link'
import { type FormEvent, useRef, useState } from 'react'

import type { LeadLookupResult, LookupClick } from '@/server/leads/lookup'

// B-2.12 (PRD LEAD-2): the form on the code lookup screen. It asks /api/lead-lookup, which checks the caller and
// returns only what is shown here (no lead names or contacts).

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; result: LeadLookupResult }
  | { status: 'error'; message: string }

function errorFor(status: number, code: string): string {
  switch (status) {
    case 400:
      return 'That is not a ZI- code. Codes look like ZI-fpj-cb, ZI-SELL-fpj-cb or ZI-SELL.'
    case 401:
      return 'You are signed out. Sign in again to look up a code.'
    case 403:
      return 'You do not have access to the code lookup.'
    case 404:
      return `No watch or click found for ${code}.`
    default:
      return 'The lookup failed. Try again in a moment.'
  }
}

// Shown in UTC so every sales user reads the same time.
function when(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const s = date.toISOString()
  return `${s.slice(0, 10)} ${s.slice(11, 16)} UTC`
}

const cell = { padding: 'calc(var(--base) / 4) calc(var(--base) / 2)', textAlign: 'left' as const }
const rule = { borderBottom: '1px solid var(--theme-elevation-150)' }

function Clicks({ code, clicks, truncated }: { code: string; clicks: LookupClick[]; truncated: boolean }) {
  if (clicks.length === 0) return <p>No clicks recorded for this code yet.</p>
  return (
    <>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <caption style={{ textAlign: 'left', fontWeight: 600 }}>Enquiry clicks for {code}</caption>
        <thead>
          <tr style={rule}>
            {['Date', 'Type', 'Page', 'Country', 'Currency', 'UTM source'].map((h) => (
              <th key={h} scope="col" style={cell}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {clicks.map((c) => (
            <tr key={c.id} style={rule}>
              <td style={cell}>{when(c.createdAt)}</td>
              <td style={cell}>{c.type}</td>
              <td style={cell}>{c.page ?? '-'}</td>
              <td style={cell}>{c.country ?? '-'}</td>
              <td style={cell}>{c.currency ?? '-'}</td>
              <td style={cell}>{c.utmSource ?? '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {truncated ? <p>Showing the newest {clicks.length} clicks.</p> : null}
    </>
  )
}

function Result({ result }: { result: LeadLookupResult }) {
  const { watch } = result
  return (
    <>
      {watch ? (
        <section aria-labelledby="lead-lookup-watch">
          <h2 id="lead-lookup-watch">Watch</h2>
          <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: 'calc(var(--base) / 4) var(--base)' }}>
            <dt>Title</dt>
            <dd>{watch.title}</dd>
            <dt>Reference</dt>
            <dd>{watch.reference ?? '-'}</dd>
            <dt>Brand</dt>
            <dd>{watch.brand?.name ?? '-'}</dd>
            <dt>Status</dt>
            <dd>{watch.status ?? '-'}</dd>
            <dt>Handle</dt>
            <dd>{watch.handle}</dd>
          </dl>
          <p>
            <Link href={`/admin/collections/watches/${encodeURIComponent(String(watch.id))}`}>
              Open {watch.title} in the admin
            </Link>
          </p>
          <h2>Photos</h2>
          {result.photos.length === 0 ? (
            <p>No photos yet.</p>
          ) : (
            <ul style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--base)', listStyle: 'none', padding: 0 }}>
              {result.photos.map((photo) => (
                <li key={photo.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- an admin preview of a stored photo address */}
                  <img src={photo.url} alt={photo.alt} style={{ maxWidth: '10rem', height: 'auto' }} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : result.kind === 'sell-general' ? (
        <p>ZI-SELL: general sell enquiries, not tied to a watch.</p>
      ) : (
        <p>No watch has the handle in {result.code}.</p>
      )}
      <h2>Clicks</h2>
      <Clicks code={result.code} clicks={result.clicks} truncated={result.truncated} />
    </>
  )
}

export function LeadLookupForm() {
  const [code, setCode] = useState('')
  const [state, setState] = useState<State>({ status: 'idle' })
  // Only the answer to the newest request is shown.
  const latest = useRef(0)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = code.trim()
    if (!typed) {
      setState({ status: 'error', message: 'Type a ZI- code, for example ZI-fpj-cb.' })
      return
    }
    const request = ++latest.current
    setState({ status: 'loading' })
    let next: State
    try {
      const response = await fetch(`/api/lead-lookup?code=${encodeURIComponent(typed)}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      })
      next = response.ok
        ? { status: 'done', result: (await response.json()) as LeadLookupResult }
        : { status: 'error', message: errorFor(response.status, typed) }
    } catch {
      next = { status: 'error', message: errorFor(0, typed) }
    }
    if (request === latest.current) setState(next)
  }

  return (
    <>
      <form onSubmit={onSubmit} role="search" aria-label="Code lookup" style={{ display: 'flex', gap: 'var(--base)', alignItems: 'end', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(var(--base) / 4)' }}>
          <label htmlFor="lead-lookup-code">ZI- code</label>
          <input
            id="lead-lookup-code"
            name="code"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="lead-lookup-hint"
            style={{ padding: 'calc(var(--base) / 2)', minWidth: '18rem' }}
          />
          <span id="lead-lookup-hint">For example ZI-fpj-cb, ZI-SELL-fpj-cb or ZI-SELL.</span>
        </div>
        <button type="submit" disabled={state.status === 'loading'} style={{ padding: 'calc(var(--base) / 2) var(--base)' }}>
          Look up
        </button>
      </form>
      {state.status === 'error' ? (
        <p role="alert" style={{ color: 'var(--theme-error-500)' }}>
          {state.message}
        </p>
      ) : null}
      <div data-testid="lead-lookup-results" aria-live="polite" style={{ marginTop: 'calc(var(--base) * 2)' }}>
        {state.status === 'loading' ? <p>Looking up…</p> : null}
        {state.status === 'done' ? <Result result={state.result} /> : null}
      </div>
    </>
  )
}
