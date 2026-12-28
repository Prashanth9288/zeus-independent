import { can, type Role } from '@/access/roles'

import { type ApplyPlan, applyPlan, diffFingerprint, readDiff } from './diff'
import { buildPreview, type ImportRunRow } from './preview'

// B-5.6 (PRD ADM-2, AP-35): what the three import routes do, kept apart from the route files so it can be tested
// without a database or a running server.
//   GET  /api/imports/<id>/preview  -> the run's preview (new, changed, removed, conflicts, related rows)
//   POST /api/imports/<id>/approve  -> {"fingerprint": "<sha-256 of the difference shown>"}: pending_approval -> approved
//   POST /api/imports/<id>/apply    -> refuses a run nobody approved; the write itself is switched off (see below)
// Order matters (guide section 8.2): the caller is judged first, from the headers, before the run or the body is read.
// Only a person who may change the catalogue and signs in to the admin (owner or editor) gets past it; sales, the
// importer's system account and a signed-out visitor get 403.

export type ImportCaller = { id: number | string; role?: Role | null }

export type ImportStore = {
  findRun: (id: number) => Promise<ImportRunRow | null>
  /**
   * Sets the run to `approved`, as the caller, only if it is still `pending_approval` at `updatedAt` with the
   * difference of `fingerprint` (the table's own rule checks both inside the save). False when the run changed in
   * between (the importer stored a new difference, or someone else decided first).
   */
  approve: (id: number, updatedAt: string, fingerprint: string, caller: ImportCaller) => Promise<boolean>
}

/** Writes an approved run. Not given: the write is switched off (Person A's importer writes it with --apply-run). */
export type ApplyWriter = (id: number, plan: ApplyPlan, caller: ImportCaller) => Promise<{ written: number }>

export type ImportRouteDeps = {
  /** Payload's own sign-in check for these headers (the admin's cookie). Null: nobody. */
  authenticate: (headers: Headers) => Promise<ImportCaller | null>
  store: ImportStore
  write?: ApplyWriter
}

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

const PEOPLE_ONLY = 'Only the owner or an editor may preview, approve or apply an import run.'
const NOT_FOUND = 'There is no such import run.'
const NOT_APPROVED = 'Nobody approved this run, so nothing is applied. A person approves it in its preview first.'
const CHANGED = 'The difference changed since you looked. Reload the page and look again.'

/** The owner or an editor: 'catalogue:write' and 'admin:login' both (the importer has the first, sales the second). */
export const isImportPerson = (caller: ImportCaller | null): caller is ImportCaller =>
  caller !== null && can(caller.role, 'catalogue:write') && can(caller.role, 'admin:login')

// Postgres ids: a whole number from 1 to 2147483647 (the table's integer). Anything else cannot be a run, and asking
// the table for a larger number would fail with "out of range" instead of finding nothing.
const MAX_ID = 2_147_483_647
const runId = (id: string): number | null => (/^[1-9]\d{0,9}$/.test(id) && Number(id) <= MAX_ID ? Number(id) : null)

const isJson = (contentType: string | null): boolean =>
  (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json'

/** An approve body is one small JSON object; anything larger is refused unread. */
const MAX_BODY_BYTES = 4 * 1024

/** Reads the body as text, stopping as soon as it passes the limit (a body without a stated length included). */
async function readLimited(request: Request): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

async function readSmallJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: number; error: string }> {
  if (!isJson(request.headers.get('content-type'))) return { ok: false, status: 415, error: 'Send the request as JSON.' }
  const stated = request.headers.get('content-length')
  if (stated !== null && (!/^\d+$/.test(stated) || Number(stated) > MAX_BODY_BYTES)) return { ok: false, status: 413, error: 'The request is too large.' }
  const text = await readLimited(request)
  if (text === null) return { ok: false, status: 413, error: 'The request is too large.' }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, status: 400, error: 'The body is not valid JSON.' }
  }
}

type Gate = { ok: true; caller: ImportCaller; id: number } | { ok: false; response: Response }

async function gate(request: Request, id: string, deps: ImportRouteDeps): Promise<Gate> {
  const caller = await deps.authenticate(request.headers)
  if (!isImportPerson(caller)) return { ok: false, response: answer(403, { ok: false, error: PEOPLE_ONLY }) }
  const number = runId(id)
  if (number === null) return { ok: false, response: answer(404, { ok: false, error: NOT_FOUND }) }
  return { ok: true, caller, id: number }
}

async function guarded(what: string, work: () => Promise<Response>): Promise<Response> {
  try {
    return await work()
  } catch (error) {
    console.error(`[imports] the ${what} failed`, error)
    return answer(500, { ok: false, error: `The ${what} failed. Try again, and tell the owner if it keeps failing.` })
  }
}

export async function handleImportPreview(request: Request, id: string, deps: ImportRouteDeps): Promise<Response> {
  const checked = await gate(request, id, deps)
  if (!checked.ok) return checked.response
  return guarded('import preview', async () => {
    const row = await deps.store.findRun(checked.id)
    if (!row) return answer(404, { ok: false, error: NOT_FOUND })
    return answer(200, { ok: true, ...buildPreview(row) })
  })
}

export async function handleImportApprove(request: Request, id: string, deps: ImportRouteDeps): Promise<Response> {
  const checked = await gate(request, id, deps)
  if (!checked.ok) return checked.response
  const body = await readSmallJson(request)
  if (!body.ok) return answer(body.status, { ok: false, error: body.error })
  const fingerprint = (body.value as { fingerprint?: unknown } | null)?.fingerprint
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    return answer(400, { ok: false, error: 'Send the fingerprint of the preview you approve.' })
  }
  return guarded('approval', async () => {
    const row = await deps.store.findRun(checked.id)
    if (!row) return answer(404, { ok: false, error: NOT_FOUND })
    if (row.status !== 'pending_approval') {
      return answer(409, { ok: false, error: `This run is ${row.status.replace(/_/g, ' ')}; only a run waiting for approval can be approved.` })
    }
    const diff = readDiff(row.diff)
    if (!diff.ok) return answer(409, { ok: false, error: `The difference cannot be read (${diff.error}), so it cannot be approved.` })
    if (diffFingerprint(diff.value) !== fingerprint) return answer(409, { ok: false, error: CHANGED })
    if (!(await deps.store.approve(checked.id, row.updatedAt, fingerprint, checked.caller))) return answer(409, { ok: false, error: CHANGED })
    return answer(200, { ok: true, id: checked.id, status: 'approved' })
  })
}

export async function handleImportApply(request: Request, id: string, deps: ImportRouteDeps): Promise<Response> {
  const checked = await gate(request, id, deps)
  if (!checked.ok) return checked.response
  return guarded('apply', async () => {
    const row = await deps.store.findRun(checked.id)
    if (!row) return answer(404, { ok: false, error: NOT_FOUND })
    if (row.status !== 'approved') return answer(409, { ok: false, error: NOT_APPROVED })
    const diff = readDiff(row.diff)
    if (!diff.ok) return answer(409, { ok: false, error: `The difference cannot be read (${diff.error}), so nothing is applied.` })
    // Switched off (held, see the B-5.6 evidence): the difference names a new watch only by its handle, so its data
    // is in the run's records.jsonl on the computer that ran the importer. Person A's runner writes an approved run
    // from there, re-checking the records and the difference, and never writes a conflict.
    if (!deps.write) {
      return answer(501, {
        ok: false,
        error: `Writing from the admin is switched off. The importer writes this approved run: python -m zi_importers.runner --apply-run ${checked.id}`,
      })
    }
    const { written } = await deps.write(checked.id, applyPlan(diff.value), checked.caller)
    return answer(200, { ok: true, id: checked.id, written })
  })
}
