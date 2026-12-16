import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { imageLinkProblem } from '@/domain/rules/image-link'

// Contract C6: the same examples are read by the Python test (importers/tests/test_links.py), so the two rules
// never drift apart. Written by A-1.5.
type Vector = { url: string; status: number | null; contentType: string | null; usable: boolean; why: string }
const vectors = JSON.parse(
  readFileSync(new URL('../../vectors/image-link.json', import.meta.url), 'utf8'),
) as { cases: Vector[] }

const GOOD_URL = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/fpj-cb-1.jpg?v=1700000000'

// Characters that must never get through, built from code points so this file holds no invisible character:
// NUL, DEL, a C1 control, the no-break space, the Ogham space mark, the en space, a zero-width space, a left-to-right
// mark, the line and paragraph separators, a narrow no-break space, an invisible times, the ideographic space, the
// byte-order mark, and a lone surrogate.
const HIDDEN_CODE_POINTS = [
  0x0000, 0x007f, 0x0085, 0x00a0, 0x1680, 0x2002, 0x200b, 0x200e, 0x2028, 0x2029, 0x202f, 0x2062, 0x3000, 0xfeff,
  0xd800,
]
const char = (codePoint: number) => String.fromCharCode(codePoint)

describe('the shared examples (contract C6)', () => {
  it('holds a good spread of examples, with both answers and every kind of refusal', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(40)
    expect(vectors.cases.some((c) => c.usable)).toBe(true)
    expect(vectors.cases.some((c) => !c.usable)).toBe(true)
    // The address, the status and the content type each have refused examples of their own.
    expect(vectors.cases.some((c) => !c.usable && c.status === 200 && c.contentType?.startsWith('image/'))).toBe(true)
    expect(vectors.cases.some((c) => !c.usable && c.status !== 200)).toBe(true)
    expect(vectors.cases.some((c) => !c.usable && c.status === 200 && !c.contentType?.startsWith('image/'))).toBe(true)
  })
  it.each(vectors.cases.map((c) => [c.url, c.status, c.contentType, c.usable, c.why] as const))(
    'C6: %j with status %j and type %j is usable: %s (%s)',
    (url, status, contentType, usable) => {
      expect(imageLinkProblem(url, status, contentType) === undefined).toBe(usable)
    },
  )
})

describe('the plan: a link that is not an image, or a wrong address, is refused', () => {
  it('accepts an https cdn.shopify.com link answered 200 with an image type', () => {
    expect(imageLinkProblem(GOOD_URL, 200, 'image/jpeg')).toBeUndefined()
  })
  it('refuses a link that is not an image', () => {
    expect(imageLinkProblem(GOOD_URL, 200, 'text/html')).toMatch(/image/i)
  })
  it('refuses a wrong address', () => {
    expect(imageLinkProblem('https://example.com/a.jpg', 200, 'image/jpeg')).toMatch(/cdn\.shopify\.com/)
  })
  it('refuses a link that Shopify did not answer with 200', () => {
    expect(imageLinkProblem(GOOD_URL, 404, 'image/jpeg')).toMatch(/200/)
  })
})

describe('what is said when a link is refused', () => {
  it('says something different for each of the three reasons', () => {
    const address = imageLinkProblem('http://cdn.shopify.com/a.jpg', 200, 'image/jpeg')
    const status = imageLinkProblem(GOOD_URL, 500, 'image/jpeg')
    const type = imageLinkProblem(GOOD_URL, 200, 'text/html')
    expect(new Set([address, status, type]).size).toBe(3)
    for (const message of [address, status, type]) expect(typeof message).toBe('string')
  })
  it('never repeats the link it refuses', () => {
    const refused = imageLinkProblem('https://evil.example/secret-token-123.jpg', 200, 'image/jpeg')
    expect(refused).not.toContain('secret-token-123')
    expect(refused).not.toContain('evil.example')
  })
  it('checks the address first, then the answer, then the type', () => {
    expect(imageLinkProblem('http://x.example/a', 404, 'text/html')).toMatch(/https/)
    expect(imageLinkProblem(GOOD_URL, 404, 'text/html')).toMatch(/200/)
  })
})

describe('inputs the shared examples cannot hold (TypeScript only)', () => {
  it.each([null, undefined, 42, {}, [], true])('refuses a link that is not text: %j', (url) => {
    expect(typeof imageLinkProblem(url, 200, 'image/jpeg')).toBe('string')
  })
  it.each([null, undefined, '200', 200.5, Number.NaN, 0, -1, 2000, true, {}])(
    'refuses a status that is not exactly 200: %j',
    (status) => {
      expect(typeof imageLinkProblem(GOOD_URL, status, 'image/jpeg')).toBe('string')
    },
  )
  it.each([undefined, 7, {}, [], true])('refuses a content type that is not text: %j', (contentType) => {
    expect(typeof imageLinkProblem(GOOD_URL, 200, contentType)).toBe('string')
  })
  it('does not let a look-alike letter stand in for a letter of the host, the scheme or the content type', () => {
    const longS = char(0x017f) // folds to s under a case-insensitive unicode match
    const kelvin = char(0x212a) // folds to k
    expect(typeof imageLinkProblem(`https://cdn.${longS}hopify.com/a.jpg`, 200, 'image/jpeg')).toBe('string')
    expect(typeof imageLinkProblem(`${kelvin}ttps://cdn.shopify.com/a.jpg`, 200, 'image/jpeg')).toBe('string')
    expect(typeof imageLinkProblem(GOOD_URL, 200, `image/${kelvin}eg`)).toBe('string')
    expect(typeof imageLinkProblem(GOOD_URL, 200, `image/${longS}vg+xml`)).toBe('string')
  })
  it.each(HIDDEN_CODE_POINTS)('refuses the hidden character U+%i anywhere in the link', (codePoint) => {
    const hidden = char(codePoint)
    expect(typeof imageLinkProblem(`https://cdn.shopify.com/a${hidden}b.jpg`, 200, 'image/jpeg')).toBe('string')
    expect(typeof imageLinkProblem(`${hidden}https://cdn.shopify.com/a.jpg`, 200, 'image/jpeg')).toBe('string')
    expect(typeof imageLinkProblem(`https://cdn.shopify.com/a.jpg${hidden}`, 200, 'image/jpeg')).toBe('string')
    expect(typeof imageLinkProblem(`https://cdn.shopify.com${hidden}/a.jpg`, 200, 'image/jpeg')).toBe('string')
  })
  it('refuses a hidden character in the content type as well', () => {
    for (const codePoint of HIDDEN_CODE_POINTS) {
      expect(typeof imageLinkProblem(GOOD_URL, 200, `image/png${char(codePoint)}`)).toBe('string')
      expect(typeof imageLinkProblem(GOOD_URL, 200, `${char(codePoint)}image/png`)).toBe('string')
    }
  })
})
