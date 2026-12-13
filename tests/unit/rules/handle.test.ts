import { expect, it } from 'vitest'

import { isHandleLocked, isValidHandle, planHandleChange } from '@/domain/rules/handle'

it.each([
  'audemars-piguet',
  'le-petite-seconde-guilloche-anthracite-blue_42717',
  'cz-1706-czapek-x-fratello-promenade-transparencies-viridian-',
])('keeps the live handle %s', (h) => expect(isValidHandle(h)).toBe(true))
it.each(['', 'Has-Capitals', 'with space', 'a/b', '../x', '-starts-with-hyphen'])('rejects %j', (h) => {
  expect(isValidHandle(h)).toBe(false)
})
// A form or an import can hand over a missing value. RegExp.test turns it into the text "undefined", a valid handle.
it.each([undefined, null, 42, true, {}, ['abc']])('rejects a value that is not text: %j', (h: unknown) => {
  expect(isValidHandle(h)).toBe(false)
})

const change = { from: 'old', to: 'new' }
it('lets a draft change its handle', () => {
  expect(planHandleChange({ ...change, everActive: false, isOwner: false })).toEqual({ allowed: true, redirect: null })
})
it('stops staff renaming a handle that has been live', () => {
  expect(planHandleChange({ ...change, everActive: true, isOwner: false })).toEqual({ allowed: false, redirect: null })
})
it('lets the owner rename it, and keeps the old address working', () => {
  expect(planHandleChange({ ...change, everActive: true, isOwner: true })).toEqual({ allowed: true, redirect: change })
})

it('D11: a draft that was public on Shopify is locked', () => {
  expect(isHandleLocked({ everActive: false, shopifyVisibility: 'live' })).toBe(true)
  expect(isHandleLocked({ everActive: false, shopifyVisibility: 'unknown' })).toBe(true)
})
it('a draft that was never public may be renamed', () => {
  expect(isHandleLocked({ everActive: false, shopifyVisibility: 'hidden' })).toBe(false)
  expect(isHandleLocked({})).toBe(false)
})
it('D11: a record that has been live here is locked, whatever Shopify said', () => {
  expect(isHandleLocked({ everActive: true, shopifyVisibility: 'hidden' })).toBe(true)
  expect(isHandleLocked({ everActive: true, shopifyVisibility: null })).toBe(true)
})
it('a record made by hand, with no Shopify state, is not locked until it goes live', () => {
  expect(isHandleLocked({ everActive: null, shopifyVisibility: null })).toBe(false)
})
