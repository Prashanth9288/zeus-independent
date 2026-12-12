import { expect, it } from 'vitest'

import { canBeUnderRetail, isBlockedBrand, resolveAdsExcluded } from '@/domain/rules/brand-policy'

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
