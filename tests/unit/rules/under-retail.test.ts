// The brand's country is a required argument of both rules (independent-check findings, 13 Dec 2026): an Indian
// brand must wait for the owner's wording, and a caller that forgot the country would have let it through. Pass
// the brand's country, or null when it has none; the type check refuses a call that leaves it out.
import { expect, it } from 'vitest'

import { badgeProblems, percentClaimProblems } from '@/domain/rules/under-retail'

const now = new Date('2026-12-10T12:00:00Z')
const retailer = { retailerName: 'Example retailer', url: 'https://example.com/retailers', checkedOn: '2026-12-09', verified: true }
const noCountry = { country: null }

it('the brand country cannot be left out of either rule (checked by pnpm typecheck)', () => {
  // Never called: the two calls below exist only for the type check, which must refuse both.
  const forgetsTheCountry = () => [
    // @ts-expect-error the brand, with its country or null, is required
    badgeProblems('armin-strom', retailer, now),
    // @ts-expect-error brandCountry is required
    percentClaimProblems({ brandHandle: 'jacob-co', brandUnderRetail: true, watchReference: 'AB123', claim: {} }, now),
  ]
  expect(typeof forgetsTheCountry).toBe('function')
})

it('D7: complete, verified retailer evidence allows a badge', () => {
  expect(badgeProblems('armin-strom', retailer, now, noCountry)).toEqual([])
})
it.each([
  ['no evidence at all', null],
  ['no retailer name', { ...retailer, retailerName: ' ' }],
  ['no link', { ...retailer, url: null }],
  ['a link that is not https', { ...retailer, url: 'http://example.com/retailers' }],
  ['words instead of a link', { ...retailer, url: 'seen in a boutique' }],
  ['no date', { ...retailer, checkedOn: null }],
  ['a future date', { ...retailer, checkedOn: '2027-01-01' }],
  ['no owner verification', { ...retailer, verified: false }],
])('D7: refuses a badge with %s', (_why, evidence) => {
  expect(badgeProblems('armin-strom', evidence, now, noCountry)).not.toEqual([])
})
it('model guard: no badge on Patek, whatever the evidence', () => {
  expect(badgeProblems('patek-philippe', retailer, now, noCountry)).toContain('under retail is never allowed on this brand')
})

// AP-7: the four items of proof each have their own plain message, so the admin says what is missing.
it('AP-7: names every missing item of the badge proof at once', () => {
  expect(badgeProblems('armin-strom', null, now, noCountry)).toEqual([
    'retailer evidence needs the retailer name',
    'retailer evidence needs an https link to the retailer page',
    'retailer evidence needs the date it was checked',
    'retailer evidence is not verified',
  ])
})
it('AP-7: a future check date is named as such', () => {
  expect(badgeProblems('armin-strom', { ...retailer, checkedOn: '2027-01-01' }, now, noCountry)).toEqual([
    'retailer evidence date is in the future',
  ])
})
it.each(['2026-02-30', 'last week', '09-12-2026'])('AP-7: %j is not a check date', (checkedOn) => {
  expect(badgeProblems('armin-strom', { ...retailer, checkedOn }, now, noCountry)).toEqual([
    'retailer evidence needs the date it was checked',
  ])
})
it.each(['https://127.0.0.1/retailers', 'https://wa.me/919000301208', 'https://www.zeuskicks.com/pages/x'])(
  'AP-7: %s is not a link to a retailer page',
  (url) => {
    expect(badgeProblems('armin-strom', { ...retailer, url }, now, noCountry)).toEqual([
      'retailer evidence needs an https link to the retailer page',
    ])
  },
)
it('AP-7: only a tick that is exactly yes counts as the owner verifying', () => {
  expect(badgeProblems('armin-strom', { ...retailer, verified: null }, now, noCountry)).toEqual(['retailer evidence is not verified'])
  expect(
    badgeProblems('armin-strom', { ...retailer, verified: 'true' as unknown as boolean }, now, noCountry),
  ).toEqual(['retailer evidence is not verified'])
})
it.each([
  'patek-philippe',
  'audemars-piguet',
  'richard-mille',
  'rolex',
  'f-p-journe',
  'a-lange-sohne',
  'mb-f',
  ' F-P-Journe ',
])('AP-7: never an "Under retail" badge for %j, whatever the evidence', (handle) => {
  expect(badgeProblems(handle, retailer, now, noCountry)).toEqual(['under retail is never allowed on this brand'])
})
it.each(['chopard', 'franck-muller', 'Chopard '])('AP-7: no badge for %j until the owner words it', (handle) => {
  expect(badgeProblems(handle, retailer, now, noCountry)).toEqual(['under retail wording for this brand is not decided yet'])
})
it.each(['India', 'india', ' IN '])('AP-7: no badge for an Indian brand (country %j) until the owner words it', (country) => {
  expect(badgeProblems('an-indian-brand', retailer, now, { country })).toEqual([
    'under retail wording for this brand is not decided yet',
  ])
})
it.each([null, '', 'Switzerland', 'Indonesia'])('AP-7: a brand from %j may still have a badge', (country) => {
  expect(badgeProblems('armin-strom', retailer, now, { country })).toEqual([])
})

const claim = {
  percent: 30,
  reference: 'AB123',
  mrp: 1000,
  comparedPrice: 700,
  currency: 'INR',
  mrpUrl: 'https://example.com/mrp',
  comparedUrl: 'https://example.com/price',
  checkedOn: '2026-12-09',
  verified: true,
}
const input = { brandHandle: 'jacob-co', brandUnderRetail: true, watchReference: 'AB123', claim, brandCountry: null }

it('D7: a verified price comparison for this exact reference allows the percentage', () => {
  expect(percentClaimProblems(input, now)).toEqual([])
})
it.each([
  ['the brand has no verified badge', { ...input, brandUnderRetail: false }],
  ['the evidence is for another reference', { ...input, claim: { ...claim, reference: 'AB124' } }],
  ['the watch has no reference', { ...input, watchReference: null }],
  ['the prices only give 20%', { ...input, claim: { ...claim, comparedPrice: 800 } }],
  ['the MRP is missing', { ...input, claim: { ...claim, mrp: null } }],
  ['a source link is missing', { ...input, claim: { ...claim, comparedUrl: null } }],
  ['the owner has not verified it', { ...input, claim: { ...claim, verified: false } }],
])('D7: refuses the percentage when %s', (_why, bad) => {
  expect(percentClaimProblems(bad, now)).not.toEqual([])
})

it('AP-7: the plan’s messages for another reference and wrong arithmetic', () => {
  expect(percentClaimProblems({ ...input, claim: { ...claim, reference: 'AB124' } }, now)).toEqual([
    'the price evidence is for another reference',
  ])
  expect(percentClaimProblems({ ...input, claim: { ...claim, comparedPrice: 800 } }, now)).toEqual([
    'the two prices do not give that percentage',
  ])
})
it('AP-7: the percentage may be rounded by up to one point', () => {
  expect(percentClaimProblems({ ...input, claim: { ...claim, comparedPrice: 709 } }, now)).toEqual([])
  expect(percentClaimProblems({ ...input, claim: { ...claim, comparedPrice: 711 } }, now)).toEqual([
    'the two prices do not give that percentage',
  ])
})
it('AP-7: the reference must match exactly, apart from spaces at the ends', () => {
  expect(percentClaimProblems({ ...input, watchReference: ' AB123 ' }, now)).toEqual([])
  expect(percentClaimProblems({ ...input, claim: { ...claim, reference: 'AB-123' } }, now)).toEqual([
    'the price evidence is for another reference',
  ])
})
it('AP-7: names every missing item of the percentage proof at once', () => {
  expect(
    percentClaimProblems(
      { brandHandle: 'jacob-co', brandUnderRetail: true, watchReference: 'AB123', claim: {}, brandCountry: null },
      now,
    ),
  ).toEqual([
    'the price evidence needs the exact reference',
    'the claim needs a percentage between 0 and 100',
    'the price evidence needs the MRP',
    'the price evidence needs the compared price',
    'the price evidence needs the currency of both prices',
    'the MRP needs an https link to its page',
    'the compared price needs an https link to its page',
    'the price evidence needs the date it was checked',
    'price evidence is not verified',
  ])
})
it.each([
  ['the MRP link is not https', { mrpUrl: 'http://example.com/mrp' }, 'the MRP needs an https link to its page'],
  ['the compared link is a WhatsApp chat', { comparedUrl: 'https://wa.me/919000301208' }, 'the compared price needs an https link to its page'],
  ['the check date is in the future', { checkedOn: '2027-01-01' }, 'the price evidence date is in the future'],
  ['the percentage is 0', { percent: 0 }, 'the claim needs a percentage between 0 and 100'],
  ['the percentage is 100', { percent: 100 }, 'the claim needs a percentage between 0 and 100'],
  ['the MRP is negative', { mrp: -1000 }, 'the price evidence needs the MRP'],
  ['the compared price is not a number', { comparedPrice: Number.NaN }, 'the price evidence needs the compared price'],
  ['the currency is blank', { currency: ' ' }, 'the price evidence needs the currency of both prices'],
])('AP-7: refuses the percentage when %s', (_why, change, message) => {
  expect(percentClaimProblems({ ...input, claim: { ...claim, ...change } }, now)).toEqual([message])
})
it('AP-7: a watch with no reference is named as such', () => {
  expect(percentClaimProblems({ ...input, watchReference: '  ' }, now)).toEqual(['the watch has no reference'])
})
it('AP-7: no percentage without the brand’s own verified badge', () => {
  expect(percentClaimProblems({ ...input, brandUnderRetail: false }, now)).toEqual([
    'the brand has no verified under retail badge',
  ])
})
it.each(['patek-philippe', 'mb-f', 'a-lange-sohne'])('AP-7: never a percentage on %s', (brandHandle) => {
  expect(percentClaimProblems({ ...input, brandHandle }, now)).toEqual(['under retail is never allowed on this brand'])
})
it('AP-7: no percentage for Chopard or an Indian brand until the owner words it', () => {
  expect(percentClaimProblems({ ...input, brandHandle: 'chopard' }, now)).toEqual([
    'under retail wording for this brand is not decided yet',
  ])
  expect(percentClaimProblems({ ...input, brandCountry: 'India' }, now)).toEqual([
    'under retail wording for this brand is not decided yet',
  ])
})
