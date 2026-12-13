import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import { isWebLink } from '@/domain/rules/web-link'

// Contract C6: the same examples are read by the Python test, so the two rules never drift apart.
type Vector = { url: string; isWebLink: boolean; why: string }
const vectors = JSON.parse(readFileSync(new URL('../../vectors/web-link.json', import.meta.url), 'utf8')) as { cases: Vector[] }

it('reads about twenty shared examples, both answers included', () => {
  expect(vectors.cases.length).toBeGreaterThanOrEqual(20)
  expect(vectors.cases.some((c) => c.isWebLink)).toBe(true)
  expect(vectors.cases.some((c) => !c.isWebLink)).toBe(true)
})
it.each(vectors.cases.map((c) => [c.url, c.isWebLink, c.why] as const))(
  'C6: %j is a web link: %s (%s)',
  (url, expected) => {
    expect(isWebLink(url)).toBe(expected)
  },
)

// The plan's own examples.
it.each(['https://www.fpjourne.com/en/collection', 'http://www.example-brand.com/watch'])('accepts %s', (link) => {
  expect(isWebLink(link)).toBe(true)
})
it.each([
  'https://127.0.0.1/a',
  'http://192.168.1.1/admin',
  'http://localhost/a',
  'https://tbd./a',
  'https://wa.me/919000301208',
  'https://zeuskicks.com/pages/zi-brand/ming',
  'https://www.zeuskicks.com/a',
])('does not count %s as a source', (link) => expect(isWebLink(link)).toBe(false))

// Forms the web address parser turns into an IP address or one of our refused names; TypeScript only,
// because Python's parser does not rewrite them.
it.each([
  'http://0x7f.1/a',
  'http://127.1/a',
  'http://[::ffff:127.0.0.1]/a',
  'https://ZEUSKICKS.COM/a',
  'https://www.zeuskicks.com./a',
  'https://WA.ME/1',
  'https://chat.whatsapp.com/abc',
  'https://localhost./a',
])('does not count %s as a source either', (link) => expect(isWebLink(link)).toBe(false))
it.each([null, undefined])('a missing link (%s) is not a source', (link) => expect(isWebLink(link)).toBe(false))
