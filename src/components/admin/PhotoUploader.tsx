'use client'

import { useForm, useFormFields } from '@payloadcms/ui'
import { type KeyboardEvent, useState } from 'react'

import { MAX_UPLOAD_BYTES, MAX_UPLOAD_TEXT } from '@/server/photos/upload-limit'

// A-2.7 (contract C8, PRD ADM-3): the upload panel on the photo screen. Registered by file path on the Images table; the
// file and both exports never move, and the component takes no props: it reads the open photo from the admin form.
//
// It sends a file or a picture address to POST /api/photos/upload with the brand, alt text, credit and source already on
// the screen, and puts the link that comes back into the form. Nothing is stored until the editor presses Save.
//
// The parts that draw the panel live in this one file on purpose: src/components/admin/ holds screens of both people,
// and each file there has one owner.

const ENDPOINT = '/api/photos/upload'
const TAKEN_DOWN = 'removed_on_request'
const ACCEPTED = 'image/jpeg,image/png,image/gif,image/webp,image/avif'
const TRY_AGAIN = 'The photo could not be uploaded. Try again, and tell the owner if it keeps failing.'
/** The statuses whose message the endpoint writes for the editor to read. */
const EXPLAINED = [400, 401, 403, 404, 413, 415, 422, 502, 503]

type State = { kind: 'idle' } | { kind: 'working' } | { kind: 'done'; replaced: boolean } | { kind: 'failed'; message: string }

export type PhotoUploadPanelProps = {
  brandId: number | string | undefined
  alt: string
  credit: string
  sourceUrl: string
  /** The link the record holds now; empty for a photo that has no picture yet. */
  url: string
  permission: string | undefined
  /** Called with the new link. `replaced` is true when the record already held a different picture. */
  onUploaded?: (link: string, replaced: boolean) => void
}

type Reply = { link: string } | { message: string }

async function readReply(response: Response): Promise<Reply> {
  if (!response.ok && !EXPLAINED.includes(response.status)) return { message: TRY_AGAIN }
  try {
    const body = (await response.json()) as { url?: unknown; error?: unknown } | null
    if (response.ok) return typeof body?.url === 'string' && body.url !== '' ? { link: body.url } : { message: TRY_AGAIN }
    return { message: typeof body?.error === 'string' && body.error !== '' ? body.error : TRY_AGAIN }
  } catch {
    return { message: TRY_AGAIN }
  }
}

export function PhotoUploadPanel({ brandId, alt, credit, sourceUrl, url, permission, onUploaded }: PhotoUploadPanelProps) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [file, setFile] = useState<File | null>(null)
  const [address, setAddress] = useState('')
  // A file input cannot be emptied from a value; a new key draws a fresh one after an upload.
  const [round, setRound] = useState(0)

  if (permission === TAKEN_DOWN) {
    return <p style={{ margin: '0 0 24px' }}>This photo was taken down, and its record is kept. Add a new photo for a new picture.</p>
  }

  const fail = (message: string) => setState({ kind: 'failed', message })

  async function upload() {
    if (state.kind === 'working') return
    const picture = address.trim()
    if (!brandId || !alt.trim() || !credit.trim() || !sourceUrl.trim()) {
      return fail('Fill in the brand, alt text, credit and source address first.')
    }
    if (file && picture) return fail('Give a file or an address, not both.')
    if (!file && !picture) return fail('Choose a file or type an address first.')
    if (file && file.size > MAX_UPLOAD_BYTES) return fail(`The picture is larger than ${MAX_UPLOAD_TEXT}.`)

    const body = new FormData()
    body.append('brandId', String(brandId))
    body.append('alt', alt)
    body.append('credit', credit)
    body.append('sourceUrl', sourceUrl)
    if (file) body.append('file', file)
    else body.append('address', picture)

    setState({ kind: 'working' })
    try {
      const reply = await readReply(await fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', body }))
      if ('message' in reply) return fail(reply.message)
      const replaced = url !== '' && url !== reply.link
      setFile(null)
      setAddress('')
      setRound((count) => count + 1)
      setState({ kind: 'done', replaced })
      onUploaded?.(reply.link, replaced)
    } catch {
      // The reason (an address, a refused connection) stays out of the screen.
      fail(TRY_AGAIN)
    }
  }

  // Enter in a text box would otherwise submit the form around it, which saves the record.
  function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void upload()
  }

  return (
    <fieldset style={{ border: '1px solid var(--theme-elevation-150)', margin: '0 0 24px', padding: '12px 16px' }}>
      <legend style={{ padding: '0 6px' }}>Upload a picture</legend>
      {/* The admin takes the margins off paragraphs, so the spacing is set here. */}
      <div style={{ alignItems: 'flex-start', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ margin: 0 }}>
          Fill in the brand, alt text, credit and source address first. Then choose a file of up to {MAX_UPLOAD_TEXT}, or
          give the address of a picture.
        </p>
        <label>
          Picture file{' '}
          <input key={round} type="file" accept={ACCEPTED} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <label style={{ alignSelf: 'stretch' }}>
          or picture address (https)
          <input
            type="url"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={onEnter}
            style={{
              background: 'var(--theme-input-bg)',
              border: '1px solid var(--theme-elevation-150)',
              color: 'var(--theme-elevation-800)',
              display: 'block',
              marginTop: 4,
              padding: '8px 12px',
              width: '100%',
            }}
          />
        </label>
        <button type="button" disabled={state.kind === 'working'} onClick={upload}>
          {state.kind === 'working' ? 'Uploading…' : 'Upload photo'}
        </button>
        {state.kind === 'done' ? (
          <p role="status" style={{ margin: 0 }}>
            Uploaded, and the link is filled in above.
            {state.replaced ? ' This is a new picture, so its permission is set back to not cleared.' : ''} Press Save to
            keep it.
          </p>
        ) : null}
        {state.kind === 'failed' ? (
          <p role="alert" style={{ color: 'var(--theme-error-500)', margin: 0 }}>
            {state.message}
          </p>
        ) : null}
      </div>
    </fieldset>
  )
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export function PhotoUploader() {
  const brand = useFormFields(([fields]) => fields.brand?.value)
  const url = useFormFields(([fields]) => fields.url?.value)
  const alt = useFormFields(([fields]) => fields.alt?.value)
  const credit = useFormFields(([fields]) => fields.credit?.value)
  const sourceUrl = useFormFields(([fields]) => fields.sourceUrl?.value)
  const permission = useFormFields(([fields]) => fields.permission?.value)
  const { dispatchFields, setModified } = useForm()
  return (
    <PhotoUploadPanel
      brandId={typeof brand === 'number' || typeof brand === 'string' ? brand : undefined}
      alt={text(alt)}
      credit={text(credit)}
      sourceUrl={text(sourceUrl)}
      url={text(url)}
      permission={typeof permission === 'string' ? permission : undefined}
      onUploaded={(link, replaced) => {
        dispatchFields({ type: 'UPDATE', path: 'url', value: link })
        // Nobody has cleared the new picture, whatever was said about the old one (rule R9).
        if (replaced) dispatchFields({ type: 'UPDATE', path: 'permission', value: 'not_cleared' })
        setModified(true)
      }}
    />
  )
}

export default PhotoUploader
