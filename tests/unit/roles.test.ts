import { describe, expect, it } from 'vitest'

import { can, ROLES, type Action, type Role } from '@/access/roles'

const ACTIONS: Action[] = [
  'catalogue:read',
  'catalogue:write',
  'brand-flags:write',
  'users:manage',
  'lead:lookup',
  'admin:login',
]

describe('the four roles (implementation plan section 9.3)', () => {
  // The twelve cases written into the plan.
  it.each<[Role, Action, boolean]>([
    ['owner', 'catalogue:write', true], ['owner', 'brand-flags:write', true], ['owner', 'users:manage', true],
    ['editor', 'catalogue:write', true], ['editor', 'brand-flags:write', false], ['editor', 'users:manage', false],
    ['sales', 'catalogue:read', true], ['sales', 'lead:lookup', true], ['sales', 'catalogue:write', false],
    ['system', 'catalogue:write', true], ['system', 'brand-flags:write', false], ['system', 'admin:login', false],
  ])('%s may %s: %s', (role, action, allowed) => expect(can(role, action)).toBe(allowed))

  // The cells the plan does not spell out. Each one follows the roles table or the Task 9 table list
  // ("leads: owner and sales only").
  it.each<[Role, Action, boolean]>([
    ['owner', 'catalogue:read', true], ['owner', 'lead:lookup', true], ['owner', 'admin:login', true],
    ['editor', 'catalogue:read', true], ['editor', 'lead:lookup', false], ['editor', 'admin:login', true],
    ['sales', 'brand-flags:write', false], ['sales', 'users:manage', false], ['sales', 'admin:login', true],
    ['system', 'catalogue:read', true], ['system', 'users:manage', false], ['system', 'lead:lookup', false],
  ])('%s may %s: %s (not in the plan, from the roles table)', (role, action, allowed) =>
    expect(can(role, action)).toBe(allowed),
  )

  it('lists exactly the four roles, owner first', () => {
    expect(ROLES).toEqual(['owner', 'editor', 'sales', 'system'])
  })

  it('gives the owner every action and nobody else the user-management or brand-flag actions', () => {
    for (const action of ACTIONS) expect(can('owner', action)).toBe(true)
    for (const role of ROLES.filter((r) => r !== 'owner')) {
      expect(can(role, 'users:manage')).toBe(false)
      expect(can(role, 'brand-flags:write')).toBe(false)
    }
  })

  it.each([undefined, null, '', 'admin', 'Owner', 'OWNER', 'constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'refuses everything to a missing or unknown role: %s',
    (role) => {
      for (const action of ACTIONS) expect(can(role as Role, action)).toBe(false)
    },
  )

  it('refuses an action the table does not know', () => {
    expect(can('owner', 'everything' as Action)).toBe(false)
  })

  it('refuses a role that is not text, even one that turns into the word "owner" when read as text', () => {
    // An array or an object with a toString looks like 'owner' to a plain key lookup; the role must be a string.
    expect(can(['owner'] as never, 'users:manage')).toBe(false)
    expect(can({ toString: () => 'owner' } as never, 'users:manage')).toBe(false)
    expect(can(1 as never, 'catalogue:read')).toBe(false)
  })
})
