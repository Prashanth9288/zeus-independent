'use client'

import { useDocumentInfo, useForm, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

// A-1.8 (contract C8, PRD ADM-3): the Take down button on the photo screen. Registered by file path on the Images table
// by A-1.7; the file and both exports never move, and the component takes no props: it reads the open photo from the
// admin form. The click calls POST /api/photos/take-down, which sets the permission to removed_on_request and keeps the
// record. The photo is hidden at once, and nothing is deleted.
//
// The parts that draw the button live in this one file on purpose: src/components/admin/ holds screens of both people,
// and each file there has one owner.

const ENDPOINT = '/api/photos/take-down'
const TAKEN_DOWN = 'removed_on_request'
const TRY_AGAIN = 'The photo could not be taken down. Try again, and tell the owner if it keeps failing.'

type State = { kind: 'idle' } | { kind: 'working' } | { kind: 'done' } | { kind: 'failed'; message: string }

export type TakeDownPanelProps = {
  photoId: number | string | undefined
  permission: string | undefined
  /** Called once the server has taken the photo down. */
  onTakenDown?: () => void
}

/** The endpoint's own message for a refusal it explains (401, 403, 404); anything else gets the plain one. */
async function failureMessage(response: Response): Promise<string> {
  if (response.status !== 401 && response.status !== 403 && response.status !== 404) return TRY_AGAIN
  try {
    const body: unknown = await response.json()
    const message = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined
    return typeof message === 'string' && message !== '' ? message : TRY_AGAIN
  } catch {
    return TRY_AGAIN
  }
}

export function TakeDownPanel({ photoId, permission, onTakenDown }: TakeDownPanelProps) {
  const [state, setState] = useState<State>({ kind: 'idle' })

  if (state.kind === 'done') {
    return <p role="status">The photo is taken down and hidden from the site. The record is kept.</p>
  }
  if (photoId === undefined) return <p>Save the photo first. Then it can be taken down.</p>
  if (permission === TAKEN_DOWN) return <p>This photo is already taken down. The record is kept.</p>

  async function takeDown() {
    setState({ kind: 'working' })
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ photoId }),
      })
      if (!response.ok) {
        setState({ kind: 'failed', message: await failureMessage(response) })
        return
      }
      setState({ kind: 'done' })
      onTakenDown?.()
    } catch {
      // The reason (an address, a refused connection) stays out of the screen.
      setState({ kind: 'failed', message: TRY_AGAIN })
    }
  }

  return (
    <div>
      <button type="button" disabled={state.kind === 'working'} onClick={takeDown}>
        {state.kind === 'working' ? 'Taking the photo down…' : 'Take down photo'}
      </button>
      {state.kind === 'failed' ? <p role="alert">{state.message}</p> : null}
    </div>
  )
}

export function TakeDownButton() {
  const { id } = useDocumentInfo()
  const permission = useFormFields(([fields]) => fields.permission?.value)
  const { dispatchFields } = useForm()
  return (
    <TakeDownPanel
      photoId={id}
      permission={typeof permission === 'string' ? permission : undefined}
      // The form still holds the old permission. Without this, pressing Save afterwards would put it back.
      onTakenDown={() => dispatchFields({ type: 'UPDATE', path: 'permission', value: TAKEN_DOWN })}
    />
  )
}

export default TakeDownButton
