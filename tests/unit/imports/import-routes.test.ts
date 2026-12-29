// B-5.6 (PRD ADM-2, AP-35): the three import routes without a database. Preview, approve and apply let in only a
// person who may change the catalogue and sign in to the admin (owner or editor); approve takes only a run that waits
// for approval and only the difference the person saw; apply refuses a run that nobody approved and never writes a
// conflict. Every run and handle is made up.
import { describe, expect, it, vi } from 'vitest'

import {
  applyPlan,
  type ApplyWriter,
  diffFingerprint,
  handleImportApply,
  handleImportApprove,
  handleImportPreview,
  type ImportDiff,
  type ImportRouteDeps,
  type ImportRunRow,
} from '@/server/imports'

const diff: ImportDiff = {
  create: ['sample-atelier-ref-new'],
  update: [{ handle: 'sample-atelier-ref-1', fields: ['title'], changes: { title: { from: 'Old', to: 'New' } } }],
  conflicts: [{ handle: 'sample-atelier-ref-2', reason: 'typed in by hand', fields: ['title'] }],
  unchanged: [],
  missing: [],
  rows_differ: [],
}
const row = (more: Partial<ImportRunRow> = {}): ImportRunRow => ({
  id: 7,
  status: 'pending_approval',
  diff,
  brand: { name: 'Sample Atelier', handle: 'sample-atelier' },
  source: { name: 'Sample source', url: 'https://example.com/watches' },
  startedAt: '2026-12-20T10:00:00.000Z',
  finishedAt: '2026-12-20T10:05:00.000Z',
  updatedAt: '2026-12-20T10:05:00.000Z',
  ...more,
})

type Who = 'owner' | 'editor' | 'sales' | 'system' | 'nobody' | 'unknown-role'
function deps(who: Who, stored: ImportRunRow | null = row(), more: Partial<ImportRouteDeps> = {}) {
  const approve = vi.fn(async () => true)
  const findRun = vi.fn(async (id: number) => (stored && id === stored.id ? stored : null))
  const value: ImportRouteDeps = {
    authenticate: async () => (who === 'nobody' ? null : { id: 1, role: who as never }),
    store: { findRun, approve },
    ...more,
  }
  return { value, approve, findRun }
}

const get = () => new Request('http://localhost:3000/api/imports/7/preview')
const post = (body: unknown, type = 'application/json') =>
  new Request('http://localhost:3000/api/imports/7/x', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const read = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> })

const REFUSED: Who[] = ['nobody', 'sales', 'system', 'unknown-role']

describe('who may call the routes', () => {
  it.each(REFUSED)('%s gets 403 from all three, before anything is read', async (who) => {
    const d = deps(who)
    for (const response of [
      await handleImportPreview(get(), '7', d.value),
      await handleImportApprove(post('not json at all'), '7', d.value),
      await handleImportApply(post('not json at all'), '7', d.value),
    ]) {
      expect(response.status).toBe(403)
    }
    expect(d.findRun).not.toHaveBeenCalled()
    expect(d.approve).not.toHaveBeenCalled()
  })

  it.each(['owner', 'editor'] as const)('%s may read the preview', async (who) => {
    const response = await handleImportPreview(get(), '7', deps(who).value)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('preview', () => {
  it('answers with the lists, the counts and the fingerprint of what is shown', async () => {
    const { status, body } = await read(await handleImportPreview(get(), '7', deps('editor').value))
    expect(status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.fingerprint).toBe(diffFingerprint(diff))
    expect(body.canApprove).toBe(true)
    expect((body.diff as ImportDiff).conflicts[0].handle).toBe('sample-atelier-ref-2')
  })

  it('answers 404 for a run that does not exist', async () => {
    expect((await handleImportPreview(get(), '8', deps('owner').value)).status).toBe(404)
  })

  // Ids are Postgres integers (at most 2147483647): anything else is 404 without asking the table, which would answer
  // a larger number with an "out of range" fault (500).
  it.each(['abc', '7.5', '-7', '', '07', '1'.repeat(20), '2147483648', '999999999999'])('answers 404 for "%s" without asking the table', async (id) => {
    const d = deps('owner')
    expect((await handleImportPreview(get(), id, d.value)).status).toBe(404)
    expect(d.findRun).not.toHaveBeenCalled()
  })

  it('still finds the largest id there can be', async () => {
    const d = deps('owner', row({ id: 2147483647 }))
    expect((await handleImportPreview(get(), '2147483647', d.value)).status).toBe(200)
  })
})

describe('approve', () => {
  const fingerprint = diffFingerprint(diff)

  it('approves a run that waits for approval, for the difference the person saw', async () => {
    const d = deps('editor')
    const { status, body } = await read(await handleImportApprove(post({ fingerprint }), '7', d.value))
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, status: 'approved' })
    expect(d.approve).toHaveBeenCalledWith(7, '2026-12-20T10:05:00.000Z', fingerprint, { id: 1, role: 'editor' })
  })

  it('refuses a body that is not JSON (415) or has no fingerprint (400)', async () => {
    const d = deps('owner')
    expect((await handleImportApprove(post({ fingerprint }, 'text/plain'), '7', d.value)).status).toBe(415)
    expect((await handleImportApprove(post('{oops'), '7', d.value)).status).toBe(400)
    expect((await handleImportApprove(post({}), '7', d.value)).status).toBe(400)
    expect((await handleImportApprove(post({ fingerprint: 'x'.repeat(64) }), '7', d.value)).status).toBe(400)
    expect(d.approve).not.toHaveBeenCalled()
  })

  it('answers 404 for a run that does not exist', async () => {
    expect((await handleImportApprove(post({ fingerprint }), '8', deps('owner').value)).status).toBe(404)
  })

  it.each(['running', 'blocked', 'failed', 'approved', 'applied', 'rejected'])('refuses a run that is %s (409)', async (status) => {
    const d = deps('owner', row({ status }))
    expect((await handleImportApprove(post({ fingerprint }), '7', d.value)).status).toBe(409)
    expect(d.approve).not.toHaveBeenCalled()
  })

  it('refuses when the difference changed since the person looked (409), and approves nothing', async () => {
    const d = deps('owner')
    const { status, body } = await read(await handleImportApprove(post({ fingerprint: diffFingerprint({ ...diff, create: [] }) }), '7', d.value))
    expect(status).toBe(409)
    expect(body.error).toMatch(/changed/)
    expect(d.approve).not.toHaveBeenCalled()
  })

  it('refuses a difference the screen cannot read (409)', async () => {
    const d = deps('owner', row({ diff: { create: 'everything' } }))
    expect((await handleImportApprove(post({ fingerprint }), '7', d.value)).status).toBe(409)
    expect(d.approve).not.toHaveBeenCalled()
  })

  it('answers 409 when the run changed between reading and approving', async () => {
    const d = deps('owner')
    d.approve.mockResolvedValueOnce(false)
    expect((await handleImportApprove(post({ fingerprint }), '7', d.value)).status).toBe(409)
  })

  it('answers 500 with a plain message when the store fails', async () => {
    const d = deps('owner')
    d.approve.mockRejectedValueOnce(new Error('connection to postgres://secret@db lost'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, body } = await read(await handleImportApprove(post({ fingerprint }), '7', d.value))
    errors.mockRestore()
    expect(status).toBe(500)
    expect(JSON.stringify(body)).not.toContain('postgres')
  })
})

describe('apply', () => {
  it.each(['running', 'blocked', 'failed', 'pending_approval', 'applied', 'rejected'])('refuses a run that is %s: nobody approved it (409)', async (status) => {
    const write = vi.fn<ApplyWriter>(async () => ({ written: 0 }))
    const d = deps('owner', row({ status }), { write })
    const { status: code, body } = await read(await handleImportApply(post({}), '7', d.value))
    expect(code).toBe(409)
    expect(body.error).toMatch(/approved/)
    expect(write).not.toHaveBeenCalled()
  })

  it('answers 404 for a run that does not exist', async () => {
    expect((await handleImportApply(post({}), '8', deps('owner').value)).status).toBe(404)
  })

  it('is switched off for an approved run: it writes nothing and names the importer step that writes it', async () => {
    const { status, body } = await read(await handleImportApply(post({}), '7', deps('editor', row({ status: 'approved' })).value))
    expect(status).toBe(501)
    expect(body.ok).toBe(false)
    expect(body.error).toMatch(/--apply-run 7/)
  })

  it('with a writer, hands it only the new and changed watches, never a conflict', async () => {
    const write = vi.fn<ApplyWriter>(async () => ({ written: 2 }))
    const d = deps('owner', row({ status: 'approved' }), { write })
    const { status, body } = await read(await handleImportApply(post({}), '7', d.value))
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, written: 2 })
    expect(write).toHaveBeenCalledTimes(1)
    const [id, plan] = write.mock.calls[0]
    expect(id).toBe(7)
    expect(plan).toEqual(applyPlan(diff))
    expect(JSON.stringify([plan.create, plan.update])).not.toContain('sample-atelier-ref-2')
  })

  it('refuses an approved run whose difference cannot be read (409)', async () => {
    const write = vi.fn<ApplyWriter>(async () => ({ written: 0 }))
    const d = deps('owner', row({ status: 'approved', diff: null }), { write })
    expect((await handleImportApply(post({}), '7', d.value)).status).toBe(409)
    expect(write).not.toHaveBeenCalled()
  })
})
