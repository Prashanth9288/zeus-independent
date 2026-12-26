// B-5.6 (AP-35): the ImportRuns rule that only a person (owner or editor) sets a run to 'approved', and only a run
// that waits for approval. The integration test (tests/integration/imports.int.test.ts) runs it on the real table.
import { describe, expect, it } from 'vitest'

import { onlyAPersonApproves } from '@/collections/ImportRuns'

type Args = Parameters<typeof onlyAPersonApproves>[0]
const save = (role: string | undefined, before: string | undefined, data: Record<string, unknown>) =>
  onlyAPersonApproves({
    data,
    originalDoc: before === undefined ? undefined : { id: 1, status: before },
    req: { user: role === undefined ? null : { id: 1, role } },
    operation: before === undefined ? 'create' : 'update',
  } as unknown as Args)

describe('only a person approves an import run', () => {
  it.each(['owner', 'editor'])('%s may approve a run that waits for approval', (role) => {
    expect(save(role, 'pending_approval', { status: 'approved' })).toEqual({ status: 'approved' })
  })

  it.each([['system'], ['sales'], ['unknown'], [undefined]])('%s may not', (role) => {
    expect(() => save(role, 'pending_approval', { status: 'approved' })).toThrow(/only a person/i)
  })

  it.each(['running', 'blocked', 'failed', 'applied', undefined])('a run that is %s cannot be approved, even by the owner', (before) => {
    expect(() => save('owner', before, { status: 'approved' })).toThrow(/waiting for approval/i)
  })

  it('a save that keeps an approved run approved is not an approval', () => {
    expect(save('system', 'approved', { status: 'approved', finishedAt: '2026-12-20T12:00:00.000Z' })).toMatchObject({ status: 'approved' })
    expect(save('system', 'approved', { finishedAt: '2026-12-20T12:00:00.000Z' })).toEqual({ finishedAt: '2026-12-20T12:00:00.000Z' })
  })

  it('the importer still sets every other status', () => {
    for (const status of ['running', 'blocked', 'failed', 'pending_approval', 'applied']) {
      expect(save('system', 'approved', { status })).toEqual({ status })
    }
  })

  it('refuses with the status codes the routes use (403 for the caller, 409 for the run)', () => {
    const code = (fn: () => unknown) => {
      try {
        fn()
      } catch (error) {
        return (error as { status?: number }).status
      }
    }
    expect(code(() => save('system', 'pending_approval', { status: 'approved' }))).toBe(403)
    expect(code(() => save('owner', 'running', { status: 'approved' }))).toBe(409)
  })
})
