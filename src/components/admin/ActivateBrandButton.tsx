'use client'

import { useAuth, useDocumentInfo, useForm, useFormFields } from '@payloadcms/ui'
import { useEffect, useState } from 'react'

import { canActivateBrands } from '../../domain/rules/activation-batch'

// A-1.14 (contract C8, PRD 7.4): the Activate brand button on the brand screen. Registered by file path on the Brands
// table by Person B (B-1.3); the file and both exports never move, and the component takes no props: it reads the open
// brand and the signed-in user from the admin. It shows how many watches go active and how many stay draft with their
// reasons, a box "include records that were not live on Shopify" (off), and then asks the owner to confirm. It talks to
// POST /api/activation (A-1.13, described in team/contracts/pages-and-photos.md) and is shown to the owner only; the
// endpoint refuses everyone else, so hiding the button is a courtesy and not the lock.
//
// The parts that draw the button live in this one file on purpose: src/components/admin/ holds screens of both people,
// and each file there has one owner.

const ENDPOINT = '/api/activation'
const TRY_AGAIN = 'The brand could not be activated. Try again, and tell the owner if it keeps failing.'

type Counts = { activate: number; stayDraft: number; alreadyActive: number; archived: number }
type Reasons = Record<string, number>
type Preview = { brand: { id: number | string; handle: string; status: string }; counts: Counts; reasons: Reasons }
type Refused = { id: number | string; message: string }
type Confirmed = { brandActivated: boolean; activated: number; refused: Refused[] }

type View =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: Preview; error?: string }
  | { kind: 'confirming'; preview: Preview }
  | { kind: 'working'; preview: Preview }
  | { kind: 'done'; result: Confirmed }
  | { kind: 'failed'; message: string }

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function readPreview(body: unknown): Preview | null {
  if (!isRecord(body) || body.ok !== true || body.mode !== 'preview') return null
  const { brand, counts, reasons } = body
  if (!isRecord(brand) || typeof brand.handle !== 'string' || typeof brand.status !== 'string') return null
  if (!isRecord(counts) || !isCount(counts.activate) || !isCount(counts.stayDraft) || !isCount(counts.alreadyActive) || !isCount(counts.archived)) return null
  if (!isRecord(reasons) || !Object.values(reasons).every(isCount)) return null
  return {
    brand: { id: brand.id as number | string, handle: brand.handle, status: brand.status },
    counts: { activate: counts.activate, stayDraft: counts.stayDraft, alreadyActive: counts.alreadyActive, archived: counts.archived },
    reasons: reasons as Reasons,
  }
}

function readConfirmed(body: unknown): Confirmed | null {
  if (!isRecord(body) || body.ok !== true || body.mode !== 'confirm') return null
  if (typeof body.brandActivated !== 'boolean' || !isCount(body.activated) || !Array.isArray(body.refused)) return null
  const refused: Refused[] = []
  for (const item of body.refused) {
    if (!isRecord(item) || typeof item.message !== 'string') return null
    refused.push({ id: item.id as number | string, message: item.message })
  }
  return { brandActivated: body.brandActivated, activated: body.activated, refused }
}

type Answer = { ok: true; body: unknown } | { ok: false; message: string }

/** One call to the endpoint. A refusal the endpoint explains (401 to 500 with an error text) is shown in its own words. */
async function call(brandId: number | string, mode: 'preview' | 'confirm', includeNotLive: boolean): Promise<Answer> {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brandId, mode, includeNotLive }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // Not JSON (a gateway page, say): treated as a plain failure below.
    }
    if (response.ok) return { ok: true, body }
    const explained = [401, 403, 404, 409, 422, 500].includes(response.status) && isRecord(body) && typeof body.error === 'string' && body.error !== ''
    return { ok: false, message: explained ? (body as { error: string }).error : TRY_AGAIN }
  } catch {
    // The reason (an address, a refused connection) stays out of the screen.
    return { ok: false, message: TRY_AGAIN }
  }
}

const watches = (n: number) => `${n} ${n === 1 ? 'watch' : 'watches'}`

// How a reason reads for one watch and for several. The keys are the ones the endpoint sends.
const REASON_WORDS: Record<string, [string, string]> = {
  'no reference or name': ['has no reference or name', 'have no reference or name'],
  'no brand': ['has no brand', 'have no brand'],
  'excluded brand': ['belongs to an excluded brand', 'belong to an excluded brand'],
  'no source link': ['has no source link', 'have no source link'],
  'held for review': ['is held for review', 'are held for review'],
  'not live on Shopify': ['was not live on Shopify', 'were not live on Shopify'],
}
const reasonLine = (reason: string, count: number) => `${count} ${(REASON_WORDS[reason] ?? [reason, reason])[count === 1 ? 0 : 1]}`

export type ActivateBrandPanelProps = {
  brandId: number | string | undefined
  role: string | null | undefined
  /** Called once the server has activated the brand. */
  onActivated?: () => void
}

export function ActivateBrandPanel({ brandId, role, onActivated }: ActivateBrandPanelProps) {
  const [includeNotLive, setIncludeNotLive] = useState(false)
  const [view, setView] = useState<View>({ kind: 'loading' })
  // True from the moment the box changes until the new preview has arrived: the old counts stay on screen, but the
  // button waits, so nobody confirms on counts that belong to the other state of the box.
  const [stale, setStale] = useState(false)
  const allowed = canActivateBrands(role)

  // Ask for a preview when the screen opens, and again whenever the box changes, so the counts always match the box.
  useEffect(() => {
    if (!allowed || brandId === undefined) return
    let current = true
    void call(brandId, 'preview', includeNotLive).then((answer) => {
      if (!current) return
      setStale(false)
      if (!answer.ok) return setView({ kind: 'failed', message: answer.message })
      const preview = readPreview(answer.body)
      setView(preview ? { kind: 'ready', preview } : { kind: 'failed', message: TRY_AGAIN })
    })
    return () => {
      current = false
    }
  }, [allowed, brandId, includeNotLive])

  // Anyone but the owner sees nothing at all.
  if (!allowed) return null
  if (brandId === undefined) return <p>Save the brand first. Then its watches can be activated.</p>

  async function confirm(preview: Preview) {
    setView({ kind: 'working', preview })
    const answer = await call(brandId as number | string, 'confirm', includeNotLive)
    if (!answer.ok) return setView({ kind: 'ready', preview, error: answer.message })
    const result = readConfirmed(answer.body)
    if (!result) return setView({ kind: 'ready', preview, error: TRY_AGAIN })
    setView({ kind: 'done', result })
    onActivated?.()
  }

  if (view.kind === 'loading') return <p>Checking which watches can go active…</p>
  if (view.kind === 'failed') return <p role="alert">{view.message}</p>

  if (view.kind === 'done') {
    const { result } = view
    return (
      <div>
        <p role="status">
          {result.brandActivated ? 'Brand activated.' : 'The brand was already active.'} {watches(result.activated)} activated.
        </p>
        {result.refused.length > 0 ? (
          <div>
            <p>
              {watches(result.refused.length)} {result.refused.length === 1 ? 'was' : 'were'} refused by a save rule:
            </p>
            <ul>
              {result.refused.map((item) => (
                <li key={String(item.id)}>
                  Watch {String(item.id)}: {item.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    )
  }

  const { preview } = view
  const working = view.kind === 'working'
  const { counts } = preview
  const nothingLeft = counts.activate === 0 && preview.brand.status === 'active'
  const reasonEntries = Object.entries(preview.reasons).filter(([, count]) => count > 0)

  return (
    <div>
      <p>{`${watches(counts.activate)} will go active.`}</p>
      <p>{`${watches(counts.stayDraft)} ${counts.stayDraft === 1 ? 'stays' : 'stay'} draft.`}</p>
      {reasonEntries.length > 0 ? (
        <ul>
          {reasonEntries.map(([reason, count]) => (
            <li key={reason}>{reasonLine(reason, count)}</li>
          ))}
        </ul>
      ) : null}
      <label>
        <input
          type="checkbox"
          checked={includeNotLive}
          disabled={working}
          onChange={(event) => {
            setIncludeNotLive(event.target.checked)
            setStale(true)
          }}
        />{' '}
        include records that were not live on Shopify
      </label>

      {view.kind === 'ready' && view.error ? <p role="alert">{view.error}</p> : null}

      {nothingLeft ? <p>Nothing left to activate.</p> : null}
      {!nothingLeft && view.kind === 'ready' ? (
        <button type="button" disabled={stale} onClick={() => setView({ kind: 'confirming', preview })}>
          Activate brand
        </button>
      ) : null}
      {view.kind === 'confirming' ? (
        <div>
          <p>
            The brand{counts.activate > 0 ? ` and ${watches(counts.activate)}` : ''} will go public on the site. Visitors will be able to
            see them.
          </p>
          <button type="button" onClick={() => void confirm(preview)}>
            Yes, activate
          </button>{' '}
          <button type="button" onClick={() => setView({ kind: 'ready', preview })}>
            Cancel
          </button>
        </div>
      ) : null}
      {working ? (
        <button type="button" disabled>
          Activating…
        </button>
      ) : null}
    </div>
  )
}

export function ActivateBrandButton() {
  const { id } = useDocumentInfo()
  const { user } = useAuth()
  // The form still holds the old status. Without this, pressing Save afterwards would put "draft" back.
  const hasStatusField = useFormFields(([fields]) => fields.status !== undefined)
  const { dispatchFields } = useForm()
  return (
    <ActivateBrandPanel
      brandId={id}
      role={(user as { role?: string | null } | null)?.role}
      onActivated={() => {
        if (hasStatusField) dispatchFields({ type: 'UPDATE', path: 'status', value: 'active' })
      }}
    />
  )
}

export default ActivateBrandButton
