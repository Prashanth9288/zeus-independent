import { expect, it } from 'vitest'

import { redirectChanges } from '@/domain/rules/redirects'

const w = (from: string, to: string) => ({ kind: 'watch' as const, from, to })
const b = (from: string, to: string) => ({ kind: 'brand' as const, from, to })

it('keeps one hop: after a→b, renaming b→c points a straight at c', () => {
  expect(redirectChanges([w('a', 'b')], w('b', 'c'))).toEqual({ upsert: [w('a', 'c'), w('b', 'c')], remove: [] })
})
it('never loops: renaming back removes the old redirect', () => {
  expect(redirectChanges([w('a', 'b')], w('b', 'a'))).toEqual({ upsert: [w('b', 'a')], remove: [w('a', 'b')] })
})
it('a rename to the same handle creates nothing', () => {
  expect(redirectChanges([], w('a', 'a'))).toEqual({ upsert: [], remove: [] })
})
it('a brand redirect never touches a watch redirect with the same handle', () => {
  expect(redirectChanges([w('a', 'b')], b('b', 'c'))).toEqual({ upsert: [b('b', 'c')], remove: [] })
})

it('a first rename writes one redirect', () => {
  expect(redirectChanges([], w('a', 'b'))).toEqual({ upsert: [w('a', 'b')], remove: [] })
})
it('a long chain collapses: every old handle points straight at the newest', () => {
  expect(redirectChanges([w('a', 'c'), w('b', 'c')], w('c', 'd'))).toEqual({
    upsert: [w('a', 'd'), w('b', 'd'), w('c', 'd')],
    remove: [],
  })
})
it('taking back an older handle in a chain removes only its own redirect', () => {
  // a→c and b→c exist; the watch now called c takes back a
  expect(redirectChanges([w('a', 'c'), w('b', 'c')], w('c', 'a'))).toEqual({
    upsert: [w('b', 'a'), w('c', 'a')],
    remove: [w('a', 'c')],
  })
})
it('a redirect that has nothing to do with the rename is left alone', () => {
  expect(redirectChanges([w('x', 'y')], w('a', 'b'))).toEqual({ upsert: [w('a', 'b')], remove: [] })
})
it('the new handle never keeps a redirect of its own, so it cannot send its own page away', () => {
  expect(redirectChanges([w('b', 'z')], w('a', 'b'))).toEqual({ upsert: [w('a', 'b')], remove: [w('b', 'z')] })
})
it('leaves the list it was given unchanged', () => {
  const existing = [w('a', 'b')]
  redirectChanges(existing, w('b', 'c'))
  expect(existing).toEqual([w('a', 'b')])
})
