// @vitest-environment jsdom
// B-5.6 (PRD ADM-2, AP-35): the import preview on an import run's screen. It shows a run's new, changed and removed
// watches, its conflicts (shown, never overwritten) and the related rows that differ, and lets the owner or an editor
// approve a run that waits for approval, for exactly the difference on screen. Nothing is written from here: the
// importer writes an approved run. Every handle and value is made up. The screen takes the run from the page address
// and asks the routes, which decide who may see it; it uses none of Payload's admin hooks (see the file's header).
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ImportPreviewDefault, { ImportPreview, ImportPreviewPanel, runIdFromPath } from '@/components/admin/ImportPreview'

// The first render of the file is slow on a busy machine (1.6 s seen); the default 1 s wait made it flaky.
configure({ asyncUtilTimeout: 5000 })

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const FINGERPRINT = 'a'.repeat(64)
const previewBody = (more: Record<string, unknown> = {}) => ({
  ok: true,
  run: { id: 7, status: 'pending_approval', brand: 'Sample Atelier', source: 'Sample source', startedAt: '2026-12-20T10:00:00.000Z', finishedAt: '2026-12-20T10:05:00.000Z' },
  diff: {
    create: ['sample-atelier-ref-new'],
    update: [{ handle: 'sample-atelier-ref-1', fields: ['caseDiameterMm', 'title'], changes: { caseDiameterMm: { from: 38, to: 39 }, title: { from: null, to: 'Sample One' } } }],
    conflicts: [{ handle: 'sample-atelier-ref-2', reason: 'edited here since the last import', fields: ['title'], existing: 'sample-atelier-other' }],
    unchanged: ['sample-atelier-ref-3', 'sample-atelier-ref-4'],
    missing: ['sample-atelier-ref-old'],
    rows_differ: [{ handle: 'sample-atelier-ref-3', collection: 'images', missing: 0, different: 1 }],
  },
  counts: { create: 1, update: 1, conflicts: 1, unchanged: 2, missing: 1, rows_differ: 1 },
  fingerprint: FINGERPRINT,
  problem: null,
  canApprove: true,
  ...more,
})

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => json(200, previewBody()))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const section = (name: RegExp) => screen.getByRole('region', { name })

describe('the preview of a sample run', () => {
  it('asks the preview route of this run', async () => {
    render(<ImportPreviewPanel runId={7} />)
    await screen.findByRole('heading', { name: /new watches/i })
    expect(fetchMock).toHaveBeenCalledWith('/api/imports/7/preview', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('shows its new, changed and removed lists', async () => {
    render(<ImportPreviewPanel runId={7} />)
    expect(within(await screen.findByRole('region', { name: /new watches \(1\)/i })).getByText('sample-atelier-ref-new')).toBeTruthy()
    const changed = section(/changed watches \(1\)/i)
    expect(within(changed).getByText('sample-atelier-ref-1')).toBeTruthy()
    const diameter = within(changed).getByText('caseDiameterMm').closest('tr') as HTMLElement
    expect(within(diameter).getByText('38')).toBeTruthy()
    expect(within(diameter).getByText('39')).toBeTruthy()
    const title = within(changed).getByText('title').closest('tr') as HTMLElement
    expect(within(title).getByText('empty')).toBeTruthy()
    const removed = section(/removed from the source \(1\)/i)
    expect(within(removed).getByText('sample-atelier-ref-old')).toBeTruthy()
    expect(within(removed).getByText(/not deleted/i)).toBeTruthy()
    expect(screen.getByText(/2 watches are unchanged/i)).toBeTruthy()
  })

  it('shows a conflict and says it is not overwritten', async () => {
    render(<ImportPreviewPanel runId={7} />)
    const conflicts = await screen.findByRole('region', { name: /conflicts \(1\)/i })
    expect(within(conflicts).getByText(/never overwritten/i)).toBeTruthy()
    expect(within(conflicts).getByText('sample-atelier-ref-2')).toBeTruthy()
    expect(within(conflicts).getByText('edited here since the last import')).toBeTruthy()
    expect(within(conflicts).getByText(/sample-atelier-other/)).toBeTruthy()
  })

  it('shows the related rows that differ, left alone', async () => {
    render(<ImportPreviewPanel runId={7} />)
    const rows = await screen.findByRole('region', { name: /related rows that differ \(1\)/i })
    expect(within(rows).getByText('images')).toBeTruthy()
    expect(within(rows).getByText(/left as they are/i)).toBeTruthy()
  })

  it('says what a waiting run with no watch changes would still add', async () => {
    const empty = { create: [], update: [], conflicts: [], unchanged: ['sample-atelier-ref-3'], missing: [], rows_differ: [] }
    fetchMock.mockResolvedValueOnce(json(200, previewBody({ diff: empty, counts: { create: 0, update: 0, conflicts: 0, unchanged: 1, missing: 0, rows_differ: 0 } })))
    render(<ImportPreviewPanel runId={7} />)
    expect(await screen.findByText(/no watch changes/i)).toBeTruthy()
    expect(screen.getByText(/1 watch is unchanged/i)).toBeTruthy()
  })

  it('says why a difference cannot be shown', async () => {
    fetchMock.mockResolvedValueOnce(json(200, previewBody({ diff: null, counts: null, fingerprint: null, canApprove: false, problem: 'The difference cannot be read: create is not a list.' })))
    render(<ImportPreviewPanel runId={7} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/cannot be read/)
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull()
  })
})

describe('approving', () => {
  it('nothing is approved until the person confirms; then the route gets the fingerprint of what was shown', async () => {
    const onApproved = vi.fn()
    render(<ImportPreviewPanel runId={7} onApproved={onApproved} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve this run' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/1 new and 1 changed watch will be written/i)).toBeTruthy()
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, id: 7, status: 'approved' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, approve' }))
    await screen.findByText(/approved\. nothing is written yet/i)
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/imports/7/approve',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin', body: JSON.stringify({ fingerprint: FINGERPRINT }) }),
    )
    expect(screen.getByText(/--apply-run 7/)).toBeTruthy()
    expect(onApproved).toHaveBeenCalledTimes(1)
  })

  it('cancel goes back without asking the route', async () => {
    render(<ImportPreviewPanel runId={7} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve this run' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Approve this run' })).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the route’s own reason when it refuses, and approves nothing', async () => {
    const onApproved = vi.fn()
    render(<ImportPreviewPanel runId={7} onApproved={onApproved} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve this run' }))
    fetchMock.mockResolvedValueOnce(json(409, { ok: false, error: 'The difference changed since you looked. Reload the page and look again.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, approve' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed since you looked/)
    expect(onApproved).not.toHaveBeenCalled()
  })

  it.each(['running', 'blocked', 'failed', 'approved', 'applied', 'rejected'])('offers no approval for a run that is %s, and says what it means', async (status) => {
    fetchMock.mockResolvedValueOnce(json(200, previewBody({ canApprove: false, run: { ...previewBody().run, status } })))
    render(<ImportPreviewPanel runId={7} />)
    await screen.findByRole('heading', { name: /new watches/i })
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull()
    expect(screen.getByTestId('import-status').textContent).not.toBe('')
  })

  it('says of a rejected run that a person said no and nothing of it is written (issue 151)', async () => {
    fetchMock.mockResolvedValueOnce(json(200, previewBody({ canApprove: false, run: { ...previewBody().run, status: 'rejected' } })))
    render(<ImportPreviewPanel runId={7} />)
    await screen.findByRole('heading', { name: /new watches/i })
    expect(screen.getByTestId('import-status').textContent).toMatch(/a person said no.*nothing.*written/i)
  })
})

describe('who sees it', () => {
  it('a caller the route turns away (sales, the importer) is told who may, with no lists and no button', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { ok: false, error: 'Only the owner or an editor may preview, approve or apply an import run.' }))
    render(<ImportPreviewPanel runId={7} />)
    expect(await screen.findByText(/only the owner or an editor/i)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a run not saved yet has nothing to preview', () => {
    render(<ImportPreviewPanel runId={undefined} />)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText(/nothing to preview/i)).toBeTruthy()
  })

  it('a refused or failed call shows a message, not the reason’s details', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432'))
    render(<ImportPreviewPanel runId={7} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/could not be loaded/i)
    expect(alert.textContent).not.toContain('10.0.0.5')
  })

  it('a server fault shows the plain message, not the server’s text', async () => {
    fetchMock.mockResolvedValueOnce(json(500, { ok: false, error: 'relation "import_runs" does not exist' }))
    render(<ImportPreviewPanel runId={7} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/could not be loaded/i)
    expect(alert.textContent).not.toContain('relation')
  })

  it('an answer in the wrong shape is a failure, not a blank screen', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, run: 'seven' }))
    render(<ImportPreviewPanel runId={7} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be loaded/i)
  })
})

describe('ImportPreview on the import run screen (contract C8)', () => {
  afterEach(() => window.history.pushState({}, '', '/'))

  it('is the default and the named export, and takes no props', () => {
    expect(ImportPreviewDefault).toBe(ImportPreview)
    expect(ImportPreview.length).toBe(0)
  })

  it.each([
    ['/admin/collections/import-runs/7', '7'],
    ['/admin/collections/import-runs/7/', '7'],
    ['/admin/collections/import-runs/create', undefined],
    ['/admin/collections/import-runs/7/versions', undefined],
    ['/admin/collections/watches/7', undefined],
  ])('reads the run from the address %s', (path, id) => {
    expect(runIdFromPath(path)).toBe(id)
  })

  it('asks the preview of the run open in the admin', async () => {
    window.history.pushState({}, '', '/admin/collections/import-runs/7')
    render(<ImportPreview />)
    await screen.findByRole('heading', { name: /new watches/i })
    expect(fetchMock).toHaveBeenCalledWith('/api/imports/7/preview', expect.anything())
  })

  it('on the create screen asks nothing', async () => {
    window.history.pushState({}, '', '/admin/collections/import-runs/create')
    render(<ImportPreview />)
    expect(await screen.findByText(/nothing to preview/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
