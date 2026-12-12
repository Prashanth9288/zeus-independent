import { expect, it } from 'vitest'

import { missingForActivation } from '@/domain/rules/activation'
import { checkEstimate } from '@/domain/rules/estimate'
import { isPhotoVisible } from '@/domain/rules/image-rights'

const estimate = { lowUsd: 31600, highUsd: 44000, date: '2026-12-02', sources: ['https://example.com/a'] }
it('R6: accepts a sourced, dated estimate', () => expect(checkEstimate(estimate)).toEqual([]))
it('R6: no source, no estimate', () => {
  expect(checkEstimate({ ...estimate, sources: [] })).toEqual(['estimate needs a source link'])
})
it.each(['Chrono24 dealer listings', 'example.com/a', 'ftp://example.com/a', 'https://', 'https://tbd'])(
  'D6: %j is not a source link',
  (source) => {
    expect(checkEstimate({ ...estimate, sources: [source] })).toEqual(['estimate needs a source link'])
  },
)
it('D6: one real link among written notes is enough', () => {
  expect(checkEstimate({ ...estimate, sources: ['dealer listings', 'http://example.com/a'] })).toEqual([])
})
it('R6: an estimate needs a date', () => {
  expect(checkEstimate({ ...estimate, date: null })).toEqual(['estimate needs a date'])
})
it.each(['', 'December 2026', '02-12-2026', '2026-02-30', '2026-13-01', '2026-12-02Tnonsense', '2026-12-02T99:99'])(
  'R6: %j is not a date',
  (date) => {
    expect(checkEstimate({ ...estimate, date })).toEqual(['estimate needs a date'])
  },
)
const today = new Date('2026-12-10T12:00:00Z')
it('R6: an estimate cannot be dated in the future', () => {
  expect(checkEstimate({ ...estimate, date: '2062-12-02' }, today)).toEqual(['estimate date is in the future'])
})
it('allows a date one day ahead, because India is ahead of UTC', () => {
  expect(checkEstimate({ ...estimate, date: '2026-12-11' }, today)).toEqual([])
})
it('R6: an estimate needs an amount', () => {
  expect(checkEstimate({ ...estimate, lowUsd: null, highUsd: null })).toEqual(['estimate needs an amount'])
})
it('R6: one amount is enough', () => {
  expect(checkEstimate({ ...estimate, highUsd: null })).toEqual([])
})
it.each([0, -31600, Number.NaN])('R6: %s is not an amount', (lowUsd) => {
  expect(checkEstimate({ ...estimate, lowUsd, highUsd: null })).toEqual(['estimate amounts must be above zero'])
})
it('R6: accepts the date-and-time form the database returns', () => {
  expect(checkEstimate({ ...estimate, date: '2026-12-02T00:00:00.000Z' })).toEqual([])
})
it('rejects an upside-down range', () => {
  expect(checkEstimate({ ...estimate, lowUsd: 5, highUsd: 1 })).toEqual(['estimate low is above high'])
})

const photo = { permission: 'public_credited' as const, credit: 'Photo: F.P. Journe', sourceUrl: 'https://www.fpjourne.com/x' }
it('R9: shows a credited public photo', () => expect(isPhotoVisible(photo)).toBe(true))
it('R9: shows a cleared photo that has credit and source', () => {
  expect(isPhotoVisible({ ...photo, permission: 'cleared' })).toBe(true)
})
it('R9: hides a photo removed on request', () => {
  expect(isPhotoVisible({ ...photo, permission: 'removed_on_request' })).toBe(false)
})
it('R9: hides a photo that is not cleared', () => {
  expect(isPhotoVisible({ ...photo, permission: 'not_cleared' })).toBe(false)
})
// Zero-width and joiner characters survive trim() but show nothing on the page.
it.each([null, '', '   ', '​', ' ​ ', '‌‍', '⁠', ' ​　'])(
  'R9: hides a photo whose credit is %j',
  (credit) => {
    expect(isPhotoVisible({ ...photo, credit })).toBe(false)
  },
)
it.each(['©', '1', 'Photo: F.P. Journe', '​Photo: Ochs und Junior', '写真'])('R9: a credit with %j shows', (credit) => {
  expect(isPhotoVisible({ ...photo, credit })).toBe(true)
})
it('R9: a cleared photo still needs its credit', () => {
  expect(isPhotoVisible({ ...photo, permission: 'cleared', credit: null })).toBe(false)
})
it.each([null, 'fpjourne.com'])('R9: hides a photo whose source link is %j', (sourceUrl) => {
  expect(isPhotoVisible({ ...photo, sourceUrl })).toBe(false)
})

const watch = { title: 'Fairwind', reference: null, brandHandle: 'halios', sourceUrl: 'https://example.com/w' }
it('R11: name, brand and source are enough to publish', () => expect(missingForActivation(watch)).toEqual([]))
it('PRD 7.4: a reference is enough without a name', () => {
  expect(missingForActivation({ ...watch, title: null, reference: 'FW-1' })).toEqual([])
})
it('PRD 7.4: a watch needs a reference or a name', () => {
  expect(missingForActivation({ ...watch, title: null })).toEqual(['reference or name'])
})
it.each([null, '', '   '])('PRD 7.4: a watch needs a brand, and %j is not one', (brandHandle) => {
  expect(missingForActivation({ ...watch, brandHandle })).toEqual(['brand'])
})
it.each([null, 'collections/fairwind'])('R11: with source %j it stays a draft', (sourceUrl) => {
  expect(missingForActivation({ ...watch, sourceUrl })).toEqual(['source URL'])
})
it('R5: a blocked brand is never published', () => {
  expect(missingForActivation({ ...watch, brandHandle: 'graham' })).toEqual(['brand is excluded'])
})
it('PRD 7.4: nor is a brand the owner has marked excluded', () => {
  expect(missingForActivation({ ...watch, brandExcluded: true })).toEqual(['brand is excluded'])
})
it('lists everything that is missing at once', () => {
  expect(missingForActivation({ title: null, reference: null, brandHandle: null, sourceUrl: null })).toEqual([
    'reference or name',
    'brand',
    'source URL',
  ])
})
