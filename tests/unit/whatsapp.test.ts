import { expect, expectTypeOf, it } from 'vitest'

import { enquiryUrl, type LinkWatch, quoteUrl, sellUrl, takedownUrl } from '@/domain/whatsapp/links'

const watch = { handle: 'fpj-cb', brandName: 'F.P. Journe', reference: 'CB', title: 'Chronomètre Bleu' }
const text = (url: string) => new URL(url).searchParams.get('text')

it('R1: opens the Zeus Kicks number with the watch code', () => {
  const url = new URL(enquiryUrl(watch))
  expect(url.origin + url.pathname).toBe('https://wa.me/919000301208')
  expect(text(url.href)).toBe("Hi Zeus Kicks, I'm interested in F.P. Journe CB (ZI-fpj-cb)")
})
it('R1: uses the name when a watch has no reference', () => {
  expect(text(enquiryUrl({ ...watch, reference: null }))).toBe(
    "Hi Zeus Kicks, I'm interested in F.P. Journe Chronomètre Bleu (ZI-fpj-cb)",
  )
})
it('R1: treats a blank reference as no reference', () => {
  expect(text(enquiryUrl({ ...watch, reference: '   ' }))).toBe(
    "Hi Zeus Kicks, I'm interested in F.P. Journe Chronomètre Bleu (ZI-fpj-cb)",
  )
})
it('R1: sell links carry ZI-SELL, with the handle when there is a watch', () => {
  expect(text(sellUrl())).toBe("Hi Zeus Kicks, I'd like to sell or trade my watch (ZI-SELL)")
  expect(text(sellUrl(watch))).toBe("Hi Zeus Kicks, I'd like to sell or trade my F.P. Journe CB (ZI-SELL-fpj-cb)")
})
// A title cut to a length can end in half an emoji (a lone surrogate); encodeURIComponent throws URIError on it.
it.each([
  ['a lone high surrogate at the end', 'Royal Oak \uD83D', 'Royal Oak �'],
  ['a lone low surrogate at the start', '\uDE00 Royal Oak', '� Royal Oak'],
  ['a lone surrogate in the middle', 'Royal \uD83D Oak', 'Royal � Oak'],
])('R1: builds a link for a title with %s', (_, title, shown) => {
  const watch2 = { ...watch, reference: null, title }
  expect(() => enquiryUrl(watch2)).not.toThrow()
  expect(() => sellUrl(watch2)).not.toThrow()
  expect(text(enquiryUrl(watch2))).toBe(`Hi Zeus Kicks, I'm interested in F.P. Journe ${shown} (ZI-fpj-cb)`)
})
it('R1: keeps a whole emoji as it is', () => {
  expect(text(enquiryUrl({ ...watch, reference: null, title: 'Royal Oak 😀' }))).toBe(
    "Hi Zeus Kicks, I'm interested in F.P. Journe Royal Oak 😀 (ZI-fpj-cb)",
  )
})
it('R1: encodes spaces as %20 and keeps &, #, + and accents intact', () => {
  const url = enquiryUrl({ handle: 'als-1', brandName: 'A. Lange & Söhne', reference: null, title: 'Lange 1 #2 + Date' })
  expect(url).toContain('Hi%20Zeus%20Kicks')
  expect(url).not.toContain('+')
  expect(text(url)).toBe("Hi Zeus Kicks, I'm interested in A. Lange & Söhne Lange 1 #2 + Date (ZI-als-1)")
})

// B-1.4 stand-ins (contract C7). The quote link shares the enquiry code ZI-{handle} until the owner decides
// otherwise (AP-17); the take-down link carries its own code so it is never counted as an enquiry.
it('B-1.4: quoteUrl(watch) opens the Zeus Kicks number with the enquiry code ZI-{handle}', () => {
  expectTypeOf(quoteUrl).toEqualTypeOf<(watch: LinkWatch) => string>()
  const url = new URL(quoteUrl(watch))
  expect(url.origin + url.pathname).toBe('https://wa.me/919000301208')
  expect(text(url.href)).toBe("Hi Zeus Kicks, I'd like a written quote for F.P. Journe CB (ZI-fpj-cb)")
})
it('B-1.4: takedownUrl(watchHandle, sourceUrl) asks to remove the photo, naming the watch and the source', () => {
  expectTypeOf(takedownUrl).toEqualTypeOf<(watchHandle: string, sourceUrl: string) => string>()
  const url = new URL(takedownUrl('fpj-cb', 'https://example.com/photos/cb'))
  expect(url.origin + url.pathname).toBe('https://wa.me/919000301208')
  expect(text(url.href)).toBe(
    'Hi Zeus Kicks, please remove this photo (ZI-PHOTO-fpj-cb), source: https://example.com/photos/cb',
  )
})
it('B-1.4: the enquiry and sell codes stay exactly ZI-{handle} and ZI-SELL-{handle}', () => {
  expect(text(enquiryUrl(watch))).toMatch(/\(ZI-fpj-cb\)$/)
  expect(text(sellUrl(watch))).toMatch(/\(ZI-SELL-fpj-cb\)$/)
})
