// B-5.6 (AP-35): the ImportRuns rule that only a person (owner or editor) sets a run to 'approved', only a run that
// waits for approval, and only through the preview's approve step, for the difference the person saw. An approved
// run's difference cannot change while it stays approved. The integration test (tests/integration/imports.int.test.ts)
// runs it on the real table.
import { describe, expect, it } from 'vitest'

import { IMPORT_APPROVAL, onlyAPersonApproves } from '@/collections/ImportRuns'
import { diffFingerprint, type ImportDiff } from '@/server/imports'

type Args = Parameters<typeof onlyAPersonApproves>[0]
const DIFF: ImportDiff = { create: ['sa-new'], update: [], conflicts: [], unchanged: [], missing: [], rows_differ: [] }
const AT = '2026-12-20T10:05:00.000Z'
const marker = (more: Partial<{ fingerprint: string; updatedAt: string }> = {}) => ({ [IMPORT_APPROVAL]: { fingerprint: diffFingerprint(DIFF), updatedAt: AT, ...more } })

const save = (role: string | undefined, before: string | undefined, data: Record<string, unknown>, context: Record<string, unknown> = {}, storedDiff: unknown = DIFF) =>
  onlyAPersonApproves({
    data,
    originalDoc: before === undefined ? undefined : { id: 1, status: before, diff: storedDiff, updatedAt: AT },
    req: { user: role === undefined ? null : { id: 1, role } },
    context,
    operation: before === undefined ? 'create' : 'update',
  } as unknown as Args)

const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return (error as { status?: number }).status
  }
  return 'saved'
}

describe('only a person approves an import run, from its preview', () => {
  it.each(['owner', 'editor'])('%s may approve a waiting run through the approve step', (role) => {
    expect(save(role, 'pending_approval', { status: 'approved' }, marker())).toEqual({ status: 'approved' })
  })

  it.each([['system'], ['sales'], ['unknown'], [undefined]])('%s may not, not even with the approve step’s marker', (role) => {
    expect(() => save(role, 'pending_approval', { status: 'approved' }, marker())).toThrow(/only a person/i)
  })

  it.each(['owner', 'editor'])('%s may not approve outside the preview (the form’s status box, the REST API, a bulk update)', (role) => {
    expect(() => save(role, 'pending_approval', { status: 'approved' })).toThrow(/import preview/i)
    expect(code(() => save(role, 'pending_approval', { status: 'approved' }))).toBe(403)
  })

  it('refuses when the stored difference is not the one the person saw', () => {
    expect(code(() => save('owner', 'pending_approval', { status: 'approved' }, marker({ fingerprint: 'b'.repeat(64) })))).toBe(409)
    // The same save also brings a new difference: it is judged, not the old one.
    expect(code(() => save('owner', 'pending_approval', { status: 'approved', diff: { ...DIFF, create: ['other'] } }, marker()))).toBe(409)
  })

  it('refuses when the row changed after the person read it', () => {
    expect(code(() => save('owner', 'pending_approval', { status: 'approved' }, marker({ updatedAt: '2026-12-20T10:06:00.000Z' })))).toBe(409)
  })

  it('refuses a difference the screen cannot show', () => {
    expect(code(() => save('owner', 'pending_approval', { status: 'approved' }, marker(), { ...DIFF, delete: ['sa-1'] }))).toBe(409)
  })

  it.each(['running', 'blocked', 'failed', 'applied', undefined])('a run that is %s cannot be approved, even by the owner', (before) => {
    expect(() => save('owner', before, { status: 'approved' }, marker())).toThrow(/waiting for approval/i)
  })

  it('refuses with the status codes the routes use (403 for the caller, 409 for the run)', () => {
    expect(code(() => save('system', 'pending_approval', { status: 'approved' }, marker()))).toBe(403)
    expect(code(() => save('owner', 'running', { status: 'approved' }, marker()))).toBe(409)
  })
})

describe('an approved run keeps the difference that was approved', () => {
  it('a save that keeps it approved and its difference as it was is not an approval', () => {
    expect(save('system', 'approved', { status: 'approved', finishedAt: '2026-12-20T12:00:00.000Z' })).toMatchObject({ status: 'approved' })
    expect(save('system', 'approved', { finishedAt: '2026-12-20T12:00:00.000Z' })).toEqual({ finishedAt: '2026-12-20T12:00:00.000Z' })
    expect(save('system', 'approved', { status: 'approved', diff: JSON.parse(JSON.stringify(DIFF)) })).toMatchObject({ status: 'approved' })
  })

  it.each(['system', 'owner', 'editor'])('%s cannot change the difference while it stays approved', (role) => {
    expect(code(() => save(role, 'approved', { diff: { ...DIFF, create: ['other'] } }))).toBe(409)
    expect(code(() => save(role, 'approved', { status: 'approved', diff: { ...DIFF, create: ['other'] } }))).toBe(409)
  })

  it('the importer may store a new difference when it puts the run back to waiting', () => {
    expect(save('system', 'approved', { status: 'pending_approval', diff: { ...DIFF, create: ['other'] } })).toMatchObject({ status: 'pending_approval' })
  })

  it('the importer still sets every other status', () => {
    for (const status of ['running', 'blocked', 'failed', 'pending_approval', 'applied']) {
      expect(save('system', 'approved', { status })).toEqual({ status })
    }
  })
})
