// Issue 151: a person can say no to an import run. Only the owner or an editor sets 'rejected', only on a run that
// waits for approval, and a rejected run stays rejected. The integration test (tests/integration/imports.int.test.ts)
// runs the rule on the real table.
import { describe, expect, it } from 'vitest'

import { IMPORT_RUN_STATUSES, onlyAPersonRejects } from '@/collections/ImportRuns'

type Args = Parameters<typeof onlyAPersonRejects>[0]

const save = (role: string | undefined, before: string | undefined, data: Record<string, unknown>) =>
  onlyAPersonRejects({
    data,
    originalDoc: before === undefined ? undefined : { id: 1, status: before },
    req: { user: role === undefined ? null : { id: 1, role } },
    context: {},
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

const others = IMPORT_RUN_STATUSES.filter((status) => status !== 'rejected')

describe('only a person rejects an import run', () => {
  it('is the last status, so the stored ones keep their place', () => {
    expect(IMPORT_RUN_STATUSES.at(-1)).toBe('rejected')
    expect(IMPORT_RUN_STATUSES).toHaveLength(7)
  })

  it.each(['owner', 'editor'])('%s may reject a waiting run', (role) => {
    expect(save(role, 'pending_approval', { status: 'rejected' })).toEqual({ status: 'rejected' })
  })

  it.each([['system'], ['sales'], ['unknown'], [undefined]])('%s may not', (role) => {
    expect(() => save(role, 'pending_approval', { status: 'rejected' })).toThrow(/only a person/i)
    expect(code(() => save(role, 'pending_approval', { status: 'rejected' }))).toBe(403)
  })

  it.each([...others.filter((status) => status !== 'pending_approval'), undefined])('a run that is %s cannot be rejected, even by the owner', (before) => {
    expect(() => save('owner', before, { status: 'rejected' })).toThrow(/waiting for approval/i)
    expect(code(() => save('owner', before, { status: 'rejected' }))).toBe(409)
  })
})

describe('a rejected run stays rejected', () => {
  it.each(['owner', 'editor', 'system', undefined])('%s cannot move it on', (role) => {
    for (const status of others) {
      expect(() => save(role, 'rejected', { status })).toThrow(/stays rejected/i)
      expect(code(() => save(role, 'rejected', { status }))).toBe(409)
    }
  })

  it('a save that leaves the status alone is not refused', () => {
    expect(save('system', 'rejected', { finishedAt: '2026-12-20T12:00:00.000Z' })).toEqual({ finishedAt: '2026-12-20T12:00:00.000Z' })
    expect(save('editor', 'rejected', { status: 'rejected' })).toEqual({ status: 'rejected' })
  })
})

describe('the rule leaves every other save alone', () => {
  it.each(['system', 'owner'])('%s', (role) => {
    for (const before of others) for (const status of others) expect(save(role, before, { status })).toEqual({ status })
    expect(save(role, undefined, { status: 'running' })).toEqual({ status: 'running' })
  })
})
