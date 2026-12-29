import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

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

// B-6.3 (P6-14) DRAFT: the international selling terms (payment, insured shipping, duties, delivery country) wait for
// the accountant (AP-40) and counsel (AP-25). Until the status is 'approved', the quote link sends exactly today's text
// and no page shows the FAQ. The wording lives in src/features/legal/wording.ts; domain code may not import a feature,
// so src/domain/whatsapp/quote-terms.ts keeps a copy that these tests pin equal (the MODEL_SCOPE_LABEL pattern).
describe('B-6.3 international selling terms (DRAFT, waiting for the accountant, AP-40)', () => {
  const TODAY = "Hi Zeus Kicks, I'd like a written quote for F.P. Journe CB (ZI-fpj-cb)"

  afterEach(() => {
    vi.doUnmock('@/domain/whatsapp/quote-terms')
    vi.resetModules()
  })

  const loadWithStatus = async (status: 'draft' | 'approved') => {
    vi.resetModules()
    vi.doMock('@/domain/whatsapp/quote-terms', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/domain/whatsapp/quote-terms')>()),
      QUOTE_TERMS_STATUS: status,
    }))
    return import('@/domain/whatsapp/links')
  }

  it('the status is draft today, in wording.ts and in the domain copy', async () => {
    const wording = await import('@/features/legal/wording')
    const terms = await import('@/domain/whatsapp/quote-terms')
    expect(wording.INTERNATIONAL_TERMS_STATUS).toBe('draft')
    expect(terms.QUOTE_TERMS_STATUS).toBe(wording.INTERNATIONAL_TERMS_STATUS)
    expect(terms.QUOTE_TERMS_LINE).toBe(wording.QUOTE_TERMS_LINE_DRAFT)
  })

  it('while not approved, quoteUrl() sends exactly today’s text', async () => {
    const links = await loadWithStatus('draft')
    expect(text(links.quoteUrl(watch))).toBe(TODAY)
  })

  it('once approved, quoteUrl() adds the terms line on its own line after the enquiry code', async () => {
    const { QUOTE_TERMS_LINE } = await import('@/domain/whatsapp/quote-terms')
    const links = await loadWithStatus('approved')
    expect(text(links.quoteUrl(watch))).toBe(`${TODAY}\n${QUOTE_TERMS_LINE}`)
    // The shared inbox reads the first ZI- code in a message (src/server/leads/whatsapp-api.ts): the line adds none.
    expect(QUOTE_TERMS_LINE).not.toMatch(/ZI-/i)
  })

  it('approval changes only the quote link: enquiry, sell and photo links stay the same', async () => {
    const draft = await loadWithStatus('draft')
    const others = (links: typeof draft) => [
      links.enquiryUrl(watch),
      links.sellUrl(watch),
      links.sellUrl(),
      links.takedownUrl('fpj-cb', 'https://example.com/p'),
    ]
    const before = others(draft)
    const approved = await loadWithStatus('approved')
    expect(approved.quoteUrl(watch)).not.toBe(draft.quoteUrl(watch))
    expect(others(approved)).toEqual(before)
  })

  describe('the draft wording', () => {
    const drafts = async () => {
      const wording = await import('@/features/legal/wording')
      return [
        wording.QUOTE_TERMS_LINE_DRAFT,
        ...wording.INTERNATIONAL_TERMS_FAQ_DRAFT.flatMap(({ question, answer }) => [question, answer]),
      ]
    }

    it('has a quote line and FAQ answers on payment, insured shipping, duties and the delivery country', async () => {
      const wording = await import('@/features/legal/wording')
      expect(wording.QUOTE_TERMS_LINE_DRAFT).toMatch(/pay/i)
      expect(wording.QUOTE_TERMS_LINE_DRAFT).toMatch(/insured/i)
      expect(wording.QUOTE_TERMS_LINE_DRAFT).toMatch(/dut/i)
      const answers = wording.INTERNATIONAL_TERMS_FAQ_DRAFT.map((entry) => entry.answer).join(' ')
      for (const topic of [/bank transfer/i, /escrow/i, /insured/i, /carrier/i, /import duties/i, /country/i])
        expect(answers).toMatch(topic)
    })

    // Security review (27 Dec): a quote arrives in a chat, so the payment answer must not teach buyers to pay whatever
    // account or escrow link a message names; someone posing as the business would use exactly that.
    it('the payment answer names only the registered business account and warns against changed details and links', async () => {
      const wording = await import('@/features/legal/wording')
      const payment = wording.INTERNATIONAL_TERMS_FAQ_DRAFT.find((entry) => /pay/i.test(entry.question))?.answer ?? ''
      expect(payment).toMatch(/registered business name/i)
      expect(payment).toMatch(/never change our bank details by message/i)
      expect(payment).toMatch(/never send a payment or escrow link/i)
      expect(payment).toMatch(/calling the number shown on this site/i)
    })

    it('never names a price, a currency amount or a currency', async () => {
      for (const sentence of await drafts()) {
        expect(sentence).not.toMatch(/\d/)
        expect(sentence).not.toMatch(/[₹$€£¥]/)
        expect(sentence).not.toMatch(/\b(INR|USD|EUR|GBP|AED|CHF|SGD|HKD|JPY|rupees?|dollars?|euros?|pounds?)\b/i)
      }
    })

    // The two AP-17 trust promises stay the only promises the site makes.
    it('makes no promise: no guarantee, authenticity, refund, warranty or "free"', async () => {
      for (const sentence of await drafts())
        expect(sentence).not.toMatch(/guarantee|authentic|genuine|refund|warrant|\bfree\b|promise/i)
    })

    it('is shown nowhere: only wording.ts and the domain copy under src/ hold a draft sentence', async () => {
      // Symbolic links are skipped, so a link loop cannot make the walk run forever.
      const files = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const path = join(dir, entry.name)
          if (entry.isSymbolicLink()) return []
          if (entry.isDirectory()) return files(path)
          return /\.(tsx?|jsx?|mjs|mdx?|json)$/.test(entry.name) ? [path] : []
        })
      const src = join(process.cwd(), 'src')
      const domainCopy = join(src, 'domain', 'whatsapp', 'quote-terms.ts')
      const allowed = [join(src, 'features', 'legal', 'wording.ts'), domainCopy]
      // Only quoteUrl() may use the domain copy, and only behind the status gate.
      const gate = join(src, 'domain', 'whatsapp', 'links.ts')
      const sentences = await drafts()
      const hits = files(src)
        .filter((path) => !allowed.includes(path))
        .filter((path) => {
          const body = readFileSync(path, 'utf8')
          const named = /INTERNATIONAL_TERMS_FAQ_DRAFT|QUOTE_TERMS_LINE_DRAFT/.test(body)
          const copyUsed = path !== gate && /\bQUOTE_TERMS_LINE\b|quote-terms/.test(body)
          return named || copyUsed || sentences.some((s) => body.includes(s))
        })
      expect(hits).toEqual([])
    })

    it('ops/legal/international-terms.md quotes every draft sentence word for word, for the accountant', async () => {
      const pack = readFileSync(join(process.cwd(), 'ops', 'legal', 'international-terms.md'), 'utf8')
      expect(pack).toMatch(/DRAFT/)
      expect(pack).toMatch(/AP-40/)
      for (const sentence of await drafts()) expect(pack).toContain(sentence)
    })
  })
})
