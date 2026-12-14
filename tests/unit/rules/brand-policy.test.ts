import { expect, it } from 'vitest'

import {
  canBeUnderRetail,
  isBlockedBrand,
  isPolicyHandle,
  mayHaveStockLink,
  resolveAdsExcluded,
} from '@/domain/rules/brand-policy'
import policy from '@/domain/rules/brand-policy.json'

it.each(['graham', 'raymond-weil', 'nomos-glashutte', 'oris'])('R5: blocks %s', (h) => {
  expect(isBlockedBrand(h)).toBe(true)
})
it('R3: rolex is not a Zeus Independent brand', () => expect(isBlockedBrand('rolex')).toBe(true))
it('R5: matches the whole handle, not part of it', () => expect(isBlockedBrand('boris-watches')).toBe(false))
it.each(['patek-philippe', 'audemars-piguet', 'richard-mille', 'rolex'])('model guard: %s is never under retail', (h) => {
  expect(canBeUnderRetail(h)).toBe(false)
})
it('R4: other brands may be under retail', () => expect(canBeUnderRetail('armin-strom')).toBe(true))
it('R2: a brand is kept out of ads unless someone says otherwise', () => {
  expect(resolveAdsExcluded('ming')).toBe(true)
})
it('R2: another brand can be allowed into ads on purpose', () => {
  expect(resolveAdsExcluded('ming', false)).toBe(false)
})
it.each(['patek-philippe', 'audemars-piguet', 'rolex'])('R3: %s can never be put into ads', (h) => {
  expect(resolveAdsExcluded(h, false)).toBe(true)
})
// Handles can be typed by hand, so a capital or a stray space must not get past a rule.
it.each(['Graham', 'graham ', ' ORIS', 'Rolex'])('R5: %j is still blocked', (h) => {
  expect(isBlockedBrand(h)).toBe(true)
})
it('R3: nor does it let Patek into ads, or Rolex be under retail', () => {
  expect(resolveAdsExcluded('Patek-Philippe ', false)).toBe(true)
  expect(canBeUnderRetail(' Rolex')).toBe(false)
})

it('R3: a brand with its own rules can never be renamed', () => {
  expect(isPolicyHandle('patek-philippe')).toBe(true)
  expect(isPolicyHandle('ming')).toBe(false)
})
it('R3: Patek Philippe and Audemars Piguet never get a stock link', () => {
  expect(mayHaveStockLink('patek-philippe')).toBe(false)
  expect(mayHaveStockLink('audemars-piguet')).toBe(false)
  expect(mayHaveStockLink('ming')).toBe(true)
})
it('R3: nor does a capital or a space give them one', () => {
  expect(mayHaveStockLink(' Patek-Philippe')).toBe(false)
  expect(mayHaveStockLink('AUDEMARS-PIGUET ')).toBe(false)
})
// Contract C3: the Python importers read this file, so its four old keys stay and only noStockLink is new.
it('C3: the policy file keeps its four keys and adds noStockLink', () => {
  expect(Object.keys(policy)).toEqual(['excluded', 'notZiBrand', 'neverUnderRetail', 'neverAdvertised', 'noStockLink'])
  expect(policy.noStockLink).toEqual(['patek-philippe', 'audemars-piguet'])
})
it('C3: every handle in the file is already lower case and trimmed, as the Python importers compare it', () => {
  for (const list of Object.values(policy)) {
    for (const handle of list) expect(handle).toBe(handle.trim().toLowerCase())
  }
})
it.each(['f-p-journe', 'a-lange-sohne', 'mb-f'])('AP-7: %s is never under retail', (h) => {
  expect(canBeUnderRetail(h)).toBe(false)
})
it.each([
  'graham',
  'rolex',
  'richard-mille',
  'audemars-piguet',
  'f-p-journe',
  'a-lange-sohne',
  'mb-f',
  'chopard',
  'franck-muller',
  ' Patek-Philippe ',
])('R3: %j has a rule keyed on its handle, so it is never renamed', (h) => {
  expect(isPolicyHandle(h)).toBe(true)
})
