'use client'

import { type CSSProperties, type ReactNode, useEffect, useState, useSyncExternalStore } from 'react'

import type { ImportDiff, ImportPreviewData } from '../../server/imports'

// B-5.6 (PRD ADM-2, AP-35, contract C8): the import preview on an import run's screen. Registered by B-1.5 on the
// ImportRuns table as the display-only field `preview`, by this file's path, which never moves; it takes no props and
// reads the open run from the page address. (It does not use Payload's admin hooks: @payloadcms/ui is one bundle that
// loads style sheets, which the stand-in test of contract C8, tests/unit/stubs.test.ts, cannot import.) It shows the run's new, changed and removed watches, its
// conflicts (shown, never overwritten) and the related rows that differ, and lets the owner or an editor approve a run
// that waits for approval, for exactly the difference on screen. Nothing is written from here: Person A's importer
// writes an approved run (python -m zi_importers.runner --apply-run <id>). The routes in src/app/api/imports/ decide
// who may see and approve (the owner or an editor); everyone else is told so by their 403.

const TRY_AGAIN = 'The import preview could not be loaded. Reload the page, and tell the owner if it keeps failing.'
const APPROVE_FAILED = 'The run could not be approved. Reload the page and try again.'

type Step = 'look' | 'confirm' | 'working' | 'approved'
type View =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'ready'; preview: ImportPreviewData; step: Step; error?: string }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const LISTS = ['create', 'update', 'conflicts', 'unchanged', 'missing', 'rows_differ'] as const

/** The route builds the preview; this only checks that the answer has the shape the screen draws. */
function readPreview(body: unknown): ImportPreviewData | null {
  if (!isRecord(body) || body.ok !== true || !isRecord(body.run)) return null
  const { run, diff } = body
  if (typeof run.id !== 'number' || typeof run.status !== 'string') return null
  if (diff !== null && !(isRecord(diff) && LISTS.every((key) => Array.isArray(diff[key])))) return null
  if (body.fingerprint !== null && typeof body.fingerprint !== 'string') return null
  if (body.problem !== null && typeof body.problem !== 'string') return null
  if (typeof body.canApprove !== 'boolean') return null
  return body as unknown as ImportPreviewData
}

type Answer = { ok: true; body: unknown } | { ok: false; status: number; message: string }

/** One call to a route. A refusal the route explains (an error text) is shown in its own words. */
async function call(url: string, init: RequestInit, failed: string): Promise<Answer> {
  try {
    const response = await fetch(url, { credentials: 'same-origin', ...init })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // Not JSON (a gateway page, say): a plain failure below.
    }
    if (response.ok) return { ok: true, body }
    const explained = response.status < 500 && isRecord(body) && typeof body.error === 'string' && body.error !== ''
    return { ok: false, status: response.status, message: explained ? (body as { error: string }).error : failed }
  } catch {
    // The reason (an address, a refused connection) stays out of the screen.
    return { ok: false, status: 0, message: failed }
  }
}

const STATUS_TEXT: Record<string, (id: number) => string> = {
  running: () => 'This run is still collecting. Its preview appears when it ends.',
  blocked: () => 'This run stopped at a bot or human check. The brand needs data from the owner.',
  failed: () => 'This run did not finish. See result.json in the run folder on the computer that ran it.',
  pending_approval: () => 'Waiting for approval. Nothing goes live until a person approves it.',
  approved: (id) => `Approved. Nothing is written yet: the importer writes it with python -m zi_importers.runner --apply-run ${id}.`,
  applied: () => 'Applied: the approved changes were written, or there was nothing to change.',
  rejected: () => 'Rejected: a person said no, so nothing from this run is written. Run the importer again for a new one.',
}

const watches = (n: number) => `${n} ${n === 1 ? 'watch' : 'watches'}`
const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC` : 'not recorded')

/** A stored value as text: null and missing read "empty"; long values are cut. */
function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value)
  return text.length > 200 ? `${text.slice(0, 199)}…` : text
}

const cell: CSSProperties = { padding: '0.25rem 0.75rem 0.25rem 0', textAlign: 'left', verticalAlign: 'top' }
const table: CSSProperties = { borderCollapse: 'collapse' }

function Section({ id, title, count, note, children }: { id: string; title: string; count: number; note?: string; children: ReactNode }) {
  const headingId = `import-preview-${id}`
  return (
    <section aria-labelledby={headingId} style={{ marginTop: 'calc(var(--base) * 1.5)' }}>
      <h3 id={headingId}>{`${title} (${count})`}</h3>
      {note ? <p>{note}</p> : null}
      {count === 0 ? <p>None.</p> : children}
    </section>
  )
}

function Head({ names }: { names: string[] }) {
  return (
    <thead>
      <tr>
        {names.map((name) => (
          <th key={name} scope="col" style={cell}>
            {name}
          </th>
        ))}
      </tr>
    </thead>
  )
}

function Handles({ list }: { list: string[] }) {
  return (
    <ul>
      {list.map((handle) => (
        <li key={handle}>{handle}</li>
      ))}
    </ul>
  )
}

function Lists({ diff }: { diff: ImportDiff }) {
  return (
    <>
      <Section id="create" title="New watches" count={diff.create.length} note="Added as drafts, with the run’s data.">
        <Handles list={diff.create} />
      </Section>
      <Section id="update" title="Changed watches" count={diff.update.length}>
        <table style={table}>
          <Head names={['Watch', 'Field', 'Now', 'After']} />
          <tbody>
            {diff.update.flatMap((u) =>
              Object.entries(u.changes).map(([field, change], n) => (
                <tr key={`${u.handle} ${field}`}>
                  <td style={cell}>{n === 0 ? u.handle : ''}</td>
                  <td style={cell}>{field}</td>
                  <td style={cell}>{shown(change.from)}</td>
                  <td style={cell}>{shown(change.to)}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </Section>
      <Section id="missing" title="Removed from the source" count={diff.missing.length} note="Not deleted: a person checks each one and marks it discontinued if it is.">
        <Handles list={diff.missing} />
      </Section>
      <Section id="conflicts" title="Conflicts" count={diff.conflicts.length} note="Shown here and never overwritten: each of these watches stays as it is.">
        <table style={table}>
          <Head names={['Watch', 'Why', 'Fields', 'Record here']} />
          <tbody>
            {diff.conflicts.map((c) => (
              <tr key={c.handle}>
                <td style={cell}>{c.handle}</td>
                <td style={cell}>{c.reason}</td>
                <td style={cell}>{c.fields.join(', ')}</td>
                <td style={cell}>{c.existing ? `another record: ${c.existing}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section id="rows-differ" title="Related rows that differ" count={diff.rows_differ.length} note="Photos, notes and history rows that differ from the run are left as they are.">
        <table style={table}>
          <Head names={['Watch', 'Table', 'Missing here', 'Different']} />
          <tbody>
            {diff.rows_differ.map((r) => (
              <tr key={`${r.handle} ${r.collection}`}>
                <td style={cell}>{r.handle}</td>
                <td style={cell}>{r.collection}</td>
                <td style={cell}>{r.missing}</td>
                <td style={cell}>{r.different}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <p>{`${watches(diff.unchanged.length)} ${diff.unchanged.length === 1 ? 'is' : 'are'} unchanged.`}</p>
    </>
  )
}

const noWatchChanges = (diff: ImportDiff) =>
  diff.create.length === 0 && diff.update.length === 0 && diff.conflicts.length === 0 && diff.missing.length === 0 && diff.rows_differ.length === 0

/** The run's id in the admin's address (/admin/collections/import-runs/<id>); undefined on the create screen. */
export function runIdFromPath(pathname: string): string | undefined {
  return /\/collections\/import-runs\/(\d{1,12})\/?$/.exec(pathname)?.[1]
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div style={{ marginBottom: 'calc(var(--base) * 2)' }}>
      <h2>Import preview</h2>
      {children}
    </div>
  )
}
const frame = (children: ReactNode) => <Frame>{children}</Frame>
const LOADING = 'Loading the import preview…'

export type ImportPreviewPanelProps = {
  runId: number | string | undefined
  /** Called once the server has approved the run. */
  onApproved?: () => void
}

export function ImportPreviewPanel({ runId, onApproved }: ImportPreviewPanelProps) {
  const [view, setView] = useState<View>({ kind: 'loading' })

  useEffect(() => {
    if (runId === undefined) return
    let current = true
    void call(`/api/imports/${encodeURIComponent(String(runId))}/preview`, { method: 'GET' }, TRY_AGAIN).then((answer) => {
      if (!current) return
      // Sales (and anyone else the route turns away) is told who may, not shown a fault.
      if (!answer.ok && answer.status === 403) return setView({ kind: 'refused', message: answer.message })
      if (!answer.ok) return setView({ kind: 'failed', message: answer.message })
      const preview = readPreview(answer.body)
      setView(preview ? { kind: 'ready', preview, step: 'look' } : { kind: 'failed', message: TRY_AGAIN })
    })
    return () => {
      current = false
    }
  }, [runId])

  if (runId === undefined) return frame(<p>Nothing to preview: the importer creates runs and fills in their difference.</p>)
  if (view.kind === 'loading') return frame(<p>{LOADING}</p>)
  if (view.kind === 'refused') return frame(<p>{view.message}</p>)
  if (view.kind === 'failed') return frame(<p role="alert">{view.message}</p>)

  const { preview, step, error } = view
  const status = step === 'approved' ? 'approved' : preview.run.status
  const statusText = (STATUS_TEXT[status] ?? (() => `Status: ${status}.`))(preview.run.id)
  const created = preview.diff?.create.length ?? 0
  const changed = preview.diff?.update.length ?? 0

  async function approve() {
    if (!preview.fingerprint) return
    setView({ kind: 'ready', preview, step: 'working' })
    const answer = await call(
      `/api/imports/${encodeURIComponent(String(preview.run.id))}/approve`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fingerprint: preview.fingerprint }) },
      APPROVE_FAILED,
    )
    if (!answer.ok) return setView({ kind: 'ready', preview, step: 'look', error: answer.message })
    if (!isRecord(answer.body) || answer.body.status !== 'approved') return setView({ kind: 'ready', preview, step: 'look', error: APPROVE_FAILED })
    setView({ kind: 'ready', preview, step: 'approved' })
    onApproved?.()
  }

  return frame(
    <>
      <p>
        {`${preview.run.brand ?? 'Brand not recorded'}, from ${preview.run.source ?? 'a source not recorded'}. Started ${when(preview.run.startedAt)}, ended ${when(preview.run.finishedAt)}.`}
      </p>
      <p role="status" data-testid="import-status">
        {statusText}
      </p>
      {preview.problem ? <p role="alert">{preview.problem}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {preview.diff && noWatchChanges(preview.diff) && preview.run.status === 'pending_approval' ? (
        <p>No watch changes. Approving lets the importer add the photos and notes that unchanged watches still lack.</p>
      ) : null}
      {preview.canApprove && step === 'look' ? (
        <button type="button" onClick={() => setView({ kind: 'ready', preview, step: 'confirm' })}>
          Approve this run
        </button>
      ) : null}
      {step === 'confirm' ? (
        <div>
          <p>
            {`${created} new and ${changed} changed ${changed === 1 ? 'watch' : 'watches'} will be written when the importer applies this run. Conflicts stay as they are; nothing is deleted.`}
          </p>
          <button type="button" onClick={() => void approve()}>
            Yes, approve
          </button>{' '}
          <button type="button" onClick={() => setView({ kind: 'ready', preview, step: 'look' })}>
            Cancel
          </button>
        </div>
      ) : null}
      {step === 'working' ? (
        <button type="button" disabled>
          Approving…
        </button>
      ) : null}
      {preview.diff ? <Lists diff={preview.diff} /> : null}
    </>,
  )
}

// The address of an open record does not change while its form is shown, so there is nothing to listen to.
const noSubscription = () => () => {}

export function ImportPreview() {
  // null on the server (and in the stand-in test), which draws the loading frame; in the browser React draws that
  // same frame while hydrating and then the run of the address ('' when the address names no saved run).
  const address = useSyncExternalStore(noSubscription, () => runIdFromPath(window.location.pathname) ?? '', () => null)
  if (address === null) return frame(<p>{LOADING}</p>)
  return (
    <ImportPreviewPanel
      runId={address === '' ? undefined : address}
      // The form above still holds the old status; pressing Save would put it back. Reloading shows the stored one.
      onApproved={() => window.location.reload()}
    />
  )
}

export default ImportPreview
