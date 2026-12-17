'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'

// B-2.5: the forms of the two-factor screens (src/components/admin/TwoFactor.tsx). They call the endpoints on the
// users table (/api/users/two-factor/...) and Payload's own login endpoint; the server checks everything again.

type Problem = string | null

async function post(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: res.ok, data }
}

const messageOf = (data: Record<string, unknown>, fallback: string): string => {
  if (typeof data.error === 'string') return data.error
  const errors = data.errors as { message?: string }[] | undefined
  return errors?.[0]?.message ?? fallback
}

const field = { display: 'block', marginBottom: 'var(--base)' } as const
const input = { display: 'block', width: '100%', maxWidth: '24rem', padding: '0.5rem', marginTop: '0.25rem' } as const

/** Groups a base32 secret in fours, as authenticator apps show it, so it is easy to type in. */
const grouped = (secret: string) => secret.replace(/(.{4})/g, '$1 ').trim()

export function SignInForm() {
  const router = useRouter()
  const [problem, setProblem] = useState<Problem>(null)
  const [useRecovery, setUseRecovery] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const code = String(form.get('code') ?? '').trim()
    setBusy(true)
    setProblem(null)
    const { ok, data } = await post('/api/users/login', {
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
      ...(code ? (useRecovery ? { recoveryCode: code } : { twoFactorCode: code }) : {}),
    })
    setBusy(false)
    if (ok) {
      router.push('/admin')
      router.refresh()
    }
    else setProblem(messageOf(data, 'Signing in did not work. Check the email, password and code.'))
  }

  return (
    <form onSubmit={submit} noValidate>
      <label style={field}>
        Email
        <input style={input} name="email" type="email" autoComplete="username" required />
      </label>
      <label style={field}>
        Password
        <input style={input} name="password" type="password" autoComplete="current-password" required />
      </label>
      <label style={field}>
        {useRecovery ? 'Recovery code' : 'Code from your authenticator app'}
        <input
          style={input}
          name="code"
          autoComplete="one-time-code"
          inputMode={useRecovery ? 'text' : 'numeric'}
          placeholder={useRecovery ? 'xxxx-xxxx-xxxx' : '6 digits'}
        />
      </label>
      <p>
        <button type="button" onClick={() => setUseRecovery(!useRecovery)}>
          {useRecovery ? 'Use the app code instead' : 'Lost your phone? Use a recovery code'}
        </button>
      </p>
      {problem ? <p role="alert">{problem}</p> : null}
      <button type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}

type Setup =
  | { step: 'off' }
  | { step: 'scan'; secret: string; uri: string }
  | { step: 'codes'; recoveryCodes: string[] }
  | { step: 'on' }
  | { step: 'signed-out' }

export function TwoFactorSetup({ enabled }: { enabled: boolean }) {
  const [state, setState] = useState<Setup>(enabled ? { step: 'on' } : { step: 'off' })
  const [problem, setProblem] = useState<Problem>(null)

  async function start() {
    setProblem(null)
    const { ok, data } = await post('/api/users/two-factor/start', {})
    if (ok) setState({ step: 'scan', secret: String(data.secret), uri: String(data.uri) })
    else setProblem(messageOf(data, 'Could not start. Try again.'))
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem(null)
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim()
    const { ok, data } = await post('/api/users/two-factor/confirm', { code })
    if (ok) setState({ step: 'codes', recoveryCodes: (data.recoveryCodes as string[]) ?? [] })
    else setProblem(messageOf(data, 'That code is wrong.'))
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem(null)
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim()
    const body = /^\d{6}$/.test(code) ? { code } : { recoveryCode: code }
    const { ok, data } = await post('/api/users/two-factor/disable', body)
    if (ok) setState({ step: 'signed-out' })
    else setProblem(messageOf(data, 'That code is wrong.'))
  }

  return (
    <section>
      {state.step === 'off' ? (
        <>
          <p>
            <strong>Two-factor login is off for your account.</strong>
          </p>
          <button type="button" onClick={start}>
            Set up two-factor login
          </button>
        </>
      ) : null}

      {state.step === 'scan' ? (
        <form onSubmit={confirm}>
          <p>
            In your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, ...), add an account
            and type in this key:
          </p>
          <p>
            <code style={{ fontSize: '1.25rem', letterSpacing: '0.05em' }}>{grouped(state.secret)}</code>
          </p>
          <p>
            Or open this link on the phone: <a href={state.uri}>add to authenticator</a>
          </p>
          <label style={field}>
            Then type the 6-digit code the app shows
            <input style={input} name="code" inputMode="numeric" autoComplete="one-time-code" required />
          </label>
          <button type="submit">Switch on</button>
        </form>
      ) : null}

      {state.step === 'codes' ? (
        <>
          <p>
            <strong>Two-factor login is on.</strong> Save these recovery codes somewhere safe now (your password
            manager). Each one signs you in once if you lose your phone. They are not shown again.
          </p>
          <ul style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}>
            {state.recoveryCodes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p>
            For safety you are now signed out everywhere. Once the codes are saved,{' '}
            <Link href="/admin/sign-in">sign in again</Link> with a code from your app.
          </p>
        </>
      ) : null}

      {state.step === 'on' ? (
        <form onSubmit={disable}>
          <p>
            <strong>Two-factor login is on for your account.</strong>
          </p>
          <label style={field}>
            To switch it off, type a code from your app or a recovery code
            <input style={input} name="code" autoComplete="one-time-code" required />
          </label>
          <button type="submit">Switch off</button>
        </form>
      ) : null}

      {state.step === 'signed-out' ? (
        <p>
          <strong>Two-factor login is off for your account.</strong> For safety you are now signed out everywhere:{' '}
          <Link href="/admin/sign-in">sign in again</Link>.
        </p>
      ) : null}

      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  )
}

export function OwnerResetForm() {
  const [message, setMessage] = useState<Problem>(null)

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim()
    const { ok, data } = await post('/api/users/two-factor/reset', { email })
    setMessage(ok ? `Two-factor login is now off for ${email} and they are signed out everywhere; they set it up again.` : messageOf(data, 'Could not reset.'))
  }

  return (
    <section style={{ marginTop: 'calc(var(--base) * 3)' }}>
      <h2>Reset someone who lost their phone (owner)</h2>
      <form onSubmit={reset}>
        <label style={field}>
          Their email
          <input style={input} name="email" type="email" required />
        </label>
        <button type="submit">Reset their two-factor login</button>
      </form>
      {message ? <p role="status">{message}</p> : null}
    </section>
  )
}
