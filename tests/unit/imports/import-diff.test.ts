// B-5.6 (PRD ADM-2, AP-35): reading an import run's difference (contract C10, team/contracts/importers.md section 2),
// its fingerprint, what the preview shows and what an apply may write. Every handle and value is made up.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { applyPlan, buildPreview, diffFingerprint, type ImportDiff, readDiff } from '@/server/imports'

const diff = (more: Partial<ImportDiff> = {}): ImportDiff => ({
  create: ['sample-atelier-ref-new'],
  update: [{ handle: 'sample-atelier-ref-1', fields: ['caseDiameterMm'], changes: { caseDiameterMm: { from: 38, to: 39 } } }],
  conflicts: [{ handle: 'sample-atelier-ref-2', reason: 'edited here since the last import', fields: ['title'] }],
  unchanged: ['sample-atelier-ref-3', 'sample-atelier-ref-4'],
  missing: ['sample-atelier-ref-old'],
  rows_differ: [{ handle: 'sample-atelier-ref-3', collection: 'images', missing: 0, different: 1 }],
  ...more,
})

const run = (more: Record<string, unknown> = {}) => ({
  id: 7,
  status: 'pending_approval',
  diff: diff(),
  brand: { name: 'Sample Atelier', handle: 'sample-atelier' },
  source: { name: 'Sample source', url: 'https://example.com/watches' },
  startedAt: '2026-12-20T10:00:00.000Z',
  finishedAt: '2026-12-20T10:05:00.000Z',
  updatedAt: '2026-12-20T10:05:00.000Z',
  ...more,
})

describe('readDiff', () => {
  it('reads the six lists of the contract', () => {
    const read = readDiff(diff())
    expect(read).toEqual({ ok: true, value: diff() })
  })

  it('keeps a conflict that names the record already there', () => {
    const value = diff({ conflicts: [{ handle: 'a', reason: 'the handle belongs to another record', fields: [], existing: 'b' }] })
    expect(readDiff(value)).toEqual({ ok: true, value })
  })

  it.each([
    ['nothing stored', null],
    ['a list instead of the object', []],
    ['text', 'create: everything'],
    ['a missing list', (() => { const d: Record<string, unknown> = { ...diff() }; delete d.missing; return d })()],
    ['a part the screen cannot show', { ...diff(), delete: ['sample-atelier-ref-1'] }],
    ['a handle that is not text', diff({ create: [5 as never] })],
    ['an empty handle', diff({ missing: [''] })],
    ['an update without its changes', diff({ update: [{ handle: 'a', fields: ['title'] } as never] })],
    ['a change without "from"', diff({ update: [{ handle: 'a', fields: ['title'], changes: { title: { to: 'x' } as never } }] })],
    ['a changed field the list does not name', diff({ update: [{ handle: 'a', fields: [], changes: { title: { from: 'x', to: 'y' } } }] })],
    ['a conflict without its reason', diff({ conflicts: [{ handle: 'a', fields: [] } as never] })],
    ['a row count that is not a whole number', diff({ rows_differ: [{ handle: 'a', collection: 'images', missing: -1, different: 0 }] })],
  ])('refuses %s', (_name, value) => {
    const read = readDiff(value)
    expect(read.ok).toBe(false)
  })
})

describe('diffFingerprint', () => {
  it('is the same for the same difference, whatever the order of its keys', () => {
    const a = diff()
    const b = Object.fromEntries(Object.entries(diff()).reverse()) as ImportDiff
    expect(diffFingerprint(a)).toBe(diffFingerprint(b))
    expect(diffFingerprint(a)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('changes when any value changes', () => {
    const other = diff({ update: [{ handle: 'sample-atelier-ref-1', fields: ['caseDiameterMm'], changes: { caseDiameterMm: { from: 38, to: 40 } } }] })
    expect(diffFingerprint(other)).not.toBe(diffFingerprint(diff()))
  })
})

describe('buildPreview', () => {
  it('shows the new, changed and removed watches, the conflicts and the counts', () => {
    const preview = buildPreview(run())
    expect(preview.run).toEqual({
      id: 7,
      status: 'pending_approval',
      brand: 'Sample Atelier',
      source: 'Sample source',
      startedAt: '2026-12-20T10:00:00.000Z',
      finishedAt: '2026-12-20T10:05:00.000Z',
    })
    expect(preview.diff?.create).toEqual(['sample-atelier-ref-new'])
    expect(preview.diff?.missing).toEqual(['sample-atelier-ref-old'])
    expect(preview.counts).toEqual({ create: 1, update: 1, conflicts: 1, unchanged: 2, missing: 1, rows_differ: 1 })
    expect(preview.fingerprint).toBe(diffFingerprint(diff()))
    expect(preview.problem).toBeNull()
    expect(preview.canApprove).toBe(true)
  })

  it.each(['running', 'blocked', 'failed', 'approved', 'applied', 'rejected'])('offers no approval for a run that is %s', (status) => {
    expect(buildPreview(run({ status })).canApprove).toBe(false)
  })

  it('offers no approval when the difference cannot be read, and says why', () => {
    const preview = buildPreview(run({ diff: { create: 'everything' } }))
    expect(preview.canApprove).toBe(false)
    expect(preview.diff).toBeNull()
    expect(preview.fingerprint).toBeNull()
    expect(preview.problem).toMatch(/cannot be read/)
  })

  it('a run with no difference yet (still running, or blocked) has no lists and no problem', () => {
    const preview = buildPreview(run({ status: 'running', diff: null }))
    expect(preview.diff).toBeNull()
    expect(preview.problem).toBeNull()
  })

  it('shows a brand or source that is not loaded as not recorded', () => {
    const preview = buildPreview(run({ brand: null, source: 12 }))
    expect(preview.run.brand).toBeNull()
    expect(preview.run.source).toBeNull()
  })
})

describe('applyPlan', () => {
  it('writes the new and the changed watches only', () => {
    const plan = applyPlan(diff())
    expect(plan.create).toEqual(['sample-atelier-ref-new'])
    expect(plan.update.map((u) => u.handle)).toEqual(['sample-atelier-ref-1'])
  })

  it('never writes a conflict, not even when the same handle is also listed as new or changed', () => {
    const plan = applyPlan(
      diff({
        create: ['sample-atelier-ref-2', 'sample-atelier-ref-new'],
        update: [{ handle: 'sample-atelier-ref-2', fields: ['title'], changes: { title: { from: 'Old', to: 'New' } } }],
      }),
    )
    expect(plan.create).toEqual(['sample-atelier-ref-new'])
    expect(plan.update).toEqual([])
    expect(plan.leftAlone.conflicts).toEqual(['sample-atelier-ref-2'])
  })

  it('deletes nothing: a removed watch and a row that differs are left alone', () => {
    const plan = applyPlan(diff())
    expect(plan.leftAlone.missing).toEqual(['sample-atelier-ref-old'])
    expect(plan.leftAlone.rowsDiffer).toEqual(['sample-atelier-ref-3'])
    expect(Object.keys(plan)).not.toContain('delete')
  })
})

describe('a difference made by Person A’s planner', () => {
  // tests/unit/imports/a-planner-diff.json is Plan.diff() exactly as importers/zi_importers/migrate/load.py made it
  // (27 Dec 2026, with A's own FakePayload double and the record() helper of importers/tests/test_load.py): an update
  // with a collection moving from an id to a name, a staff edit and a taken handle (no fields, no `existing`) as
  // conflicts, a related row that differs, a watch gone missing and a new one. See the B-5.6 evidence for the script.
  const planner = JSON.parse(readFileSync(join(import.meta.dirname, 'a-planner-diff.json'), 'utf8')) as unknown

  it('is read in full and can be approved', () => {
    const read = readDiff(planner)
    expect(read.ok).toBe(true)
    const preview = buildPreview(run({ diff: planner }))
    expect(preview.canApprove).toBe(true)
    expect(preview.counts).toEqual({ create: 1, update: 1, conflicts: 2, unchanged: 1, missing: 1, rows_differ: 1 })
  })

  it('writes neither conflict', () => {
    const read = readDiff(planner)
    if (!read.ok) throw new Error(read.error)
    const plan = applyPlan(read.value)
    expect(plan.create).toEqual(['sa-new'])
    expect(plan.update.map((u) => u.handle)).toEqual(['sa-1'])
    expect(plan.leftAlone.conflicts.sort()).toEqual(['sa-2', 'sa-5'])
  })
})
