// B-3.5 (P3-03, rule R9, guide section 12 row 30): the photo-rights report. It lists every photo by its permission
// state (the four states of the photos table: public_credited, cleared, not_cleared, removed_on_request), then by
// brand, then by source (the site of the photo's source link), with counts. It also lists, on their own, the sources
// that still have a photo at public_credited: before public launch the owner clears each one with written permission
// (AP-25) or replaces its photos. The report only reads; it never changes a permission. Made-up test values only.
import { describe, expect, it } from 'vitest'

import {
  NO_SOURCE,
  PERMISSION_STATES,
  buildRightsReport,
  sourceOf,
  type RightsInput,
} from '@/server/legal/rights-report'

const cdn = (name: string) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/files/${name}`

const sample: RightsInput = {
  brands: [
    { id: 'b1', name: 'Maison South' },
    { id: 'b2', name: 'Atelier North' },
    { id: 'b3', name: 'Empty Works' },
  ],
  watches: [
    { id: 'w1', title: 'North One' },
    { id: 'w2', title: 'North Two' },
    { id: 'w3', title: 'South Three' },
  ],
  images: [
    // Atelier North: two credited photos from the brand's own site (one with www, one without), one cleared.
    { id: 'i1', url: cdn('n1-front.jpg'), watch: 'w1', brand: 'b2', position: 1, permission: 'public_credited', credit: 'Atelier North', sourceUrl: 'https://www.example-north.com/one' },
    { id: 'i2', url: cdn('n1-back.jpg'), watch: 'w1', brand: 'b2', position: 0, permission: 'public_credited', credit: ' Atelier North press ', sourceUrl: 'https://example-north.com/press' },
    { id: 'i3', url: cdn('n2-front.jpg'), watch: 'w2', brand: 'b2', position: 0, permission: 'cleared', credit: 'Studio Lens', sourceUrl: 'https://studio-lens.example/n2' },
    // Maison South: a credited photo from the same studio, one never cleared, one taken down, one with no source link.
    { id: 'i4', url: cdn('s3-front.jpg'), watch: 'w3', brand: 'b1', position: 0, permission: 'public_credited', credit: 'Studio Lens', sourceUrl: 'https://studio-lens.example/s3' },
    { id: 'i5', url: cdn('s3-side.jpg'), watch: 'w3', brand: 'b1', position: 1, permission: 'not_cleared', credit: null, sourceUrl: null },
    { id: 'i6', url: cdn('s3-wrist.jpg'), watch: 'w3', brand: 'b1', position: 2, permission: 'removed_on_request', credit: 'Forum user', sourceUrl: 'https://forum.example/t/9' },
    { id: 'i7', url: cdn('s3-box.jpg'), watch: 'w3', brand: 'b1', position: 3, permission: 'public_credited', credit: '', sourceUrl: 'javascript:alert(1)' },
  ],
}

describe('sourceOf', () => {
  it('is the site of the source link, in lower case and without a leading www.', () => {
    expect(sourceOf('https://WWW.Example-North.com/one?x=1')).toBe('example-north.com')
    expect(sourceOf('http://studio-lens.example/a')).toBe('studio-lens.example')
  })

  it('is NO_SOURCE, "(no usable source link)", when there is no web link to name a site', () => {
    expect(NO_SOURCE).toBe('(no usable source link)')
    for (const bad of [null, undefined, '', '   ', 'not a link', 'javascript:alert(1)', 'ftp://example.com/x', 'https://']) {
      expect(sourceOf(bad)).toBe(NO_SOURCE)
    }
  })
})

describe('buildRightsReport', () => {
  it('always has the four states of the photos table, in this order, with their counts, and no other state', () => {
    const report = buildRightsReport(sample)
    expect(PERMISSION_STATES).toEqual(['public_credited', 'cleared', 'not_cleared', 'removed_on_request'])
    expect(report.states.map((s) => [s.state, s.count])).toEqual([
      ['public_credited', 4],
      ['cleared', 1],
      ['not_cleared', 1],
      ['removed_on_request', 1],
    ])
    expect(report.total).toBe(7)
  })

  it('lists every photo once, under its state, then its brand, then its source', () => {
    const report = buildRightsReport(sample)
    const listed = report.states.flatMap((s) => s.brands.flatMap((b) => b.sources.flatMap((src) => src.images.map((i) => i.id))))
    expect([...listed].sort()).toEqual(['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7'])

    const credited = report.states[0]!
    // Brands by name; inside a brand, sources by name with "no source link" last; photos by watch, then position.
    expect(credited.brands.map((b) => [b.name, b.count])).toEqual([
      ['Atelier North', 2],
      ['Maison South', 2],
    ])
    const north = credited.brands[0]!
    expect(north.sources.map((s) => [s.source, s.images.map((i) => i.id)])).toEqual([['example-north.com', ['i2', 'i1']]])
    const south = credited.brands[1]!
    expect(south.sources.map((s) => [s.source, s.images.map((i) => i.id)])).toEqual([
      ['studio-lens.example', ['i4']],
      [NO_SOURCE, ['i7']],
    ])
  })

  it('gives each photo its address, watch, position, credit and source link as stored (credit trimmed, blank as none)', () => {
    const credited = buildRightsReport(sample).states[0]!
    expect(credited.brands[0]!.sources[0]!.images[0]).toEqual({
      id: 'i2',
      url: cdn('n1-back.jpg'),
      watch: 'North One',
      position: 0,
      credit: 'Atelier North press',
      sourceUrl: 'https://example-north.com/press',
    })
    expect(credited.brands[1]!.sources[1]!.images[0]!.credit).toBeNull()
  })

  it('lists, on their own, the sources that still have a photo at public_credited, with brands, count and credits', () => {
    expect(buildRightsReport(sample).stillPublicCredited).toEqual([
      { source: 'example-north.com', brands: ['Atelier North'], images: 2, credits: ['Atelier North', 'Atelier North press'] },
      { source: 'studio-lens.example', brands: ['Maison South'], images: 1, credits: ['Studio Lens'] },
      { source: NO_SOURCE, brands: ['Maison South'], images: 1, credits: [] },
    ])
  })

  it('does not list a source whose photos are all cleared, not cleared or removed', () => {
    const sources = buildRightsReport(sample).stillPublicCredited.map((s) => s.source)
    expect(sources).not.toContain('forum.example')
    // studio-lens.example is listed only for Maison South's credited photo, not Atelier North's cleared one.
    expect(buildRightsReport(sample).stillPublicCredited.find((s) => s.source === 'studio-lens.example')?.brands).toEqual(['Maison South'])
  })

  it('keeps two brands that share a name apart in the to-clear list (names are not unique; handles are)', () => {
    const report = buildRightsReport({
      brands: [
        { id: 'b1', name: 'Twin Works' },
        { id: 'b2', name: 'Twin Works' },
      ],
      watches: [{ id: 'w1', title: 'One' }],
      images: ['b1', 'b2'].map((brand, n) => ({ id: `t${n}`, url: cdn(`t${n}.jpg`), watch: 'w1', brand, position: 0, permission: 'public_credited' as const, credit: 'C', sourceUrl: 'https://same.example/x' })),
    })
    expect(report.stillPublicCredited).toEqual([{ source: 'same.example', brands: ['Twin Works', 'Twin Works'], images: 2, credits: ['C'] }])
  })

  it('names a brand or watch it cannot find by its id, rather than dropping the photo', () => {
    const report = buildRightsReport({
      brands: [],
      watches: [],
      images: [{ id: 'i9', url: cdn('x.jpg'), watch: 'w9', brand: 'b9', position: 0, permission: 'cleared', credit: 'X', sourceUrl: 'https://x.example/' }],
    })
    const brand = report.states[1]!.brands[0]!
    expect(brand.name).toBe('(brand b9 not found)')
    expect(brand.sources[0]!.images[0]!.watch).toBe('(watch w9 not found)')
  })

  it('reports nothing to clear, and four zero counts, when there are no photos', () => {
    const report = buildRightsReport({ brands: sample.brands, watches: sample.watches, images: [] })
    expect(report.total).toBe(0)
    expect(report.states.map((s) => s.count)).toEqual([0, 0, 0, 0])
    expect(report.states.every((s) => s.brands.length === 0)).toBe(true)
    expect(report.stillPublicCredited).toEqual([])
  })

  it('never changes the input', () => {
    const copy = structuredClone(sample)
    buildRightsReport(sample)
    expect(sample).toEqual(copy)
  })
})
