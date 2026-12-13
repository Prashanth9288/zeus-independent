import { expect, it } from 'vitest'

import { diffDocs } from '@/domain/rules/diff'

it('lists only what changed, and ignores updatedAt', () => {
  const before = { title: 'a', status: 'draft', updatedAt: '1' }
  const after = { title: 'b', status: 'draft', updatedAt: '2' }
  expect(diffDocs(before, after)).toEqual({ title: { from: 'a', to: 'b' } })
})
it('records that a secret changed, never its value', () => {
  expect(diffDocs({ apiKey: 'old-key' }, { apiKey: 'new-key' })).toEqual({ apiKey: { from: '[hidden]', to: '[hidden]' } })
})

it.each(['password', 'hash', 'salt', 'apiKey', 'apiKeyIndex', 'resetPasswordToken', 'sessions'])(
  'hides %s, even when it is added or removed',
  (key) => {
    expect(diffDocs({}, { [key]: 'secret' })).toEqual({ [key]: { from: '[hidden]', to: '[hidden]' } })
    expect(diffDocs({ [key]: 'secret' }, {})).toEqual({ [key]: { from: '[hidden]', to: '[hidden]' } })
  },
)
it('an unchanged secret is not listed at all', () => {
  expect(diffDocs({ hash: 'same', title: 'a' }, { hash: 'same', title: 'a' })).toEqual({})
})
it('hides a secret inside a changed group or list too', () => {
  const before = { login: { email: 'a@example.com', password: 'old' } }
  const after = { login: { email: 'b@example.com', password: 'new' } }
  expect(diffDocs(before, after)).toEqual({
    login: { from: { email: 'a@example.com', password: '[hidden]' }, to: { email: 'b@example.com', password: '[hidden]' } },
  })
  expect(diffDocs({ list: [{ salt: 'x' }] }, { list: [{ salt: 'y' }, { salt: 'z' }] })).toEqual({
    list: { from: [{ salt: '[hidden]' }], to: [{ salt: '[hidden]' }, { salt: '[hidden]' }] },
  })
})
it('compares groups and lists by their contents, not by identity', () => {
  const before = { evidence: { url: 'https://example.com/a', verified: true }, holdReasons: ['x'] }
  const after = { evidence: { url: 'https://example.com/a', verified: true }, holdReasons: ['x'] }
  expect(diffDocs(before, after)).toEqual({})
})
it('sees a change deep inside a group', () => {
  expect(diffDocs({ g: { a: [1, 2] } }, { g: { a: [1, 3] } })).toEqual({ g: { from: { a: [1, 2] }, to: { a: [1, 3] } } })
})
it('records a field that was added or cleared', () => {
  expect(diffDocs({ title: 'a' }, { title: 'a', subtitle: 'b' })).toEqual({ subtitle: { from: undefined, to: 'b' } })
  expect(diffDocs({ subtitle: 'b' }, { subtitle: null })).toEqual({ subtitle: { from: 'b', to: null } })
})
it('treats a missing field and an undefined one as the same', () => {
  expect(diffDocs({ title: undefined }, {})).toEqual({})
})
it('compares dates by the moment they name', () => {
  expect(diffDocs({ at: new Date('2026-12-02') }, { at: new Date('2026-12-02') })).toEqual({})
  expect(diffDocs({ at: new Date('2026-12-02') }, { at: new Date('2026-12-03') })).not.toEqual({})
})
it('does not change the documents it was given', () => {
  const before = { login: { password: 'old' } }
  const after = { login: { password: 'new' } }
  diffDocs(before, after)
  expect(before.login.password).toBe('old')
  expect(after.login.password).toBe('new')
})
