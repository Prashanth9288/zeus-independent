// @vitest-environment jsdom
// B-2.1 (PUB-7): the real Enquire on WhatsApp, Get a quote and Sell or trade buttons. Each produces the exact
// message and code (ZI-{handle}, ZI-SELL, ZI-SELL-{handle}); a click fires zi_enquiry or zi_sell once with brand,
// watch, country and currency (contract C14); there is no cart wording anywhere.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { isValidElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buttonVariants } from '@/components/ui/button'
import type { EnquiryWatch } from '@/domain/whatsapp/links'
import { EnquiryButtons, QuoteButton, SellButton } from '@/features/enquiry'
import { clickContext } from '@/features/enquiry/context'
import { EnquiryLink } from '@/features/enquiry/EnquiryLink'

const watch: EnquiryWatch = {
  handle: 'fpj-cb',
  brandHandle: 'f-p-journe',
  brandName: 'F.P. Journe',
  reference: 'CB',
  title: 'Chronomètre Bleu',
}
const text = (href: string | null) => new URL(href ?? '').searchParams.get('text')
const link = (name: RegExp) => screen.getByRole('link', { name })

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] }
let gtag: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GA4_MEASUREMENT_ID', 'G-TEST000000')
  gtag = vi.fn<(...args: unknown[]) => void>()
  ;(window as GtagWindow).gtag = gtag
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-IN')
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  delete (window as GtagWindow).gtag
  delete (window as GtagWindow).dataLayer
})

const fields = { brand: 'f-p-journe', watch: 'fpj-cb', currency: 'USD', send_to: 'G-TEST000000' }

describe('EnquiryButtons', () => {
  it('opens WhatsApp in a new tab with the exact enquiry message and code ZI-{handle}', () => {
    render(<EnquiryButtons watch={watch} />)
    const a = link(/enquire on whatsapp/i)
    expect(new URL(a.getAttribute('href') ?? '').origin).toBe('https://wa.me')
    expect(text(a.getAttribute('href'))).toBe("Hi Zeus Kicks, I'm interested in F.P. Journe CB (ZI-fpj-cb)")
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('fires zi_enquiry exactly once per click, with brand, watch, country and currency', () => {
    render(<EnquiryButtons watch={watch} />)
    fireEvent.click(link(/enquire on whatsapp/i))
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'zi_enquiry', fields)
  })

  it('also shows the quote button', () => {
    render(<EnquiryButtons watch={watch} />)
    expect(link(/get a quote/i)).toBeTruthy()
  })
})

describe('QuoteButton', () => {
  it('shares the enquiry code ZI-{handle} (AP-17) and fires zi_enquiry once', () => {
    render(<QuoteButton watch={watch} />)
    const a = link(/get a quote/i)
    expect(text(a.getAttribute('href'))).toBe("Hi Zeus Kicks, I'd like a written quote for F.P. Journe CB (ZI-fpj-cb)")
    fireEvent.click(a)
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'zi_enquiry', fields)
  })
})

describe('SellButton', () => {
  it('with a watch: the code ZI-SELL-{handle}, and zi_sell fires once with the watch and its brand', () => {
    render(<SellButton watch={watch} />)
    const a = link(/sell or trade your timepiece/i)
    expect(text(a.getAttribute('href'))).toBe(
      "Hi Zeus Kicks, I'd like to sell or trade my F.P. Journe CB (ZI-SELL-fpj-cb)",
    )
    expect(a.getAttribute('target')).toBe('_blank')
    fireEvent.click(a)
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'zi_sell', fields)
  })

  it('on the brand page (brand only): the code ZI-SELL, and zi_sell records the brand without a watch', () => {
    render(<SellButton brand={{ handle: 'f-p-journe', name: 'F.P. Journe' }} />)
    const a = link(/sell or trade your timepiece/i)
    expect(text(a.getAttribute('href'))).toBe("Hi Zeus Kicks, I'd like to sell or trade my watch (ZI-SELL)")
    fireEvent.click(a)
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'zi_sell', { brand: 'f-p-journe', currency: 'USD', send_to: 'G-TEST000000' })
  })

  it('with neither a watch nor a brand: the code ZI-SELL and an event with no brand or watch', () => {
    render(<SellButton />)
    fireEvent.click(link(/sell or trade your timepiece/i))
    expect(gtag).toHaveBeenCalledWith('event', 'zi_sell', { currency: 'USD', send_to: 'G-TEST000000' })
  })
})

describe('the click still opens WhatsApp when analytics fails', () => {
  it('a throwing gtag neither stops the click nor prevents the link', () => {
    ;(window as GtagWindow).gtag = () => {
      throw new Error('blocked')
    }
    render(<EnquiryButtons watch={watch} />)
    const notPrevented = fireEvent.click(link(/enquire on whatsapp/i))
    expect(notPrevented).toBe(true)
  })
})

describe('clickContext()', () => {
  // Ruling 15 Dec 2026 (verifier finding): the browser language is not where the visitor is (most browsers say
  // en-US anywhere), so no country is guessed on the client. GA4 adds its own country to every event; B-2.2 stores
  // the country from the server request.
  it('records the currency (US dollars while the visitor has chosen none) and never guesses a country from the browser language', () => {
    expect(clickContext()).toEqual({ currency: 'USD' })
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    expect(clickContext()).toEqual({ currency: 'USD' })
  })
})

describe('a middle-click is an enquiry too', () => {
  it('fires zi_enquiry once for a middle-click (opens WhatsApp in a background tab)', () => {
    render(<EnquiryButtons watch={watch} />)
    fireEvent(link(/enquire on whatsapp/i), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'zi_enquiry', fields)
  })
  it('a right-click (button 2) fires nothing', () => {
    render(<SellButton watch={watch} />)
    fireEvent(link(/sell or trade/i), new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    expect(gtag).not.toHaveBeenCalled()
  })
})

// Verifier finding (15 Dec 2026): the blocks are server components that hand the browser only the link, the event
// and two handles; the watch record (retail price, source links, ...) never reaches the page's client data.
describe('only what a click needs reaches the browser', () => {
  const full = { ...watch, retailPriceUsd: 12345, retailSourceUrl: 'https://example.com/secret', modelKey: 'mk', description: 'long text' }
  const clientProps = (element: unknown): Record<string, unknown>[] => {
    if (!isValidElement(element)) return Array.isArray(element) ? element.flatMap(clientProps) : []
    const props = element.props as Record<string, unknown>
    const own = element.type === EnquiryLink ? [props] : []
    if (typeof element.type === 'function' && element.type !== EnquiryLink) {
      return [...own, ...clientProps((element.type as (p: unknown) => unknown)(props))]
    }
    return [...own, ...clientProps(props.children)]
  }
  it.each([
    ['EnquiryButtons', () => EnquiryButtons({ watch: full })],
    ['QuoteButton', () => QuoteButton({ watch: full })],
    ['SellButton', () => SellButton({ watch: full })],
  ])('%s passes the client link only text values: href, event, brand, watch and its label', (_, make) => {
    const passed = clientProps(make())
    expect(passed.length).toBeGreaterThan(0)
    for (const props of passed) {
      for (const key of Object.keys(props)) expect(['href', 'event', 'brand', 'watch', 'className', 'children']).toContain(key)
      // Issue 130: the look reaches the link as design-system class names only, never data.
      if ('className' in props) expect([buttonVariants(), buttonVariants({ variant: 'outline' })]).toContain(props.className)
      expect(JSON.stringify(props)).not.toMatch(/12345|secret|long text|"mk"/)
    }
  })
  it("the click link is the only client component, and the blocks stay server components", () => {
    // React honours 'use client' after comments too, so the whole file is read, not only its first line.
    const source = (file: string) => readFileSync(join(process.cwd(), 'src/features/enquiry', file), 'utf8')
    const DIRECTIVE = /^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*['"]use client['"]/
    expect(source('EnquiryLink.tsx')).toMatch(DIRECTIVE)
    for (const file of ['EnquiryButtons.tsx', 'QuoteButton.tsx', 'SellButton.tsx', 'index.ts']) {
      expect(source(file)).not.toMatch(/['"]use client['"]/)
    }
    // The pattern itself: a directive after a comment is still found.
    expect("// note\n'use client'\n").toMatch(DIRECTIVE)
  })
})

// PUB-7 / R1: enquiry only. No add-to-cart, checkout or buy-now wording in any source file.
describe('no cart wording', () => {
  const CART = /add[\s_-]*to[\s_-]*(cart|bag|basket)|\bcheckout\b|\bbuy[\s_-]*now\b|\bshopping[\s_-]*(cart|bag)\b/i
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : /\.(tsx?|jsx?|css|json)$/.test(name) ? [path] : []
    })
  it('no file under src/ uses cart, checkout or buy-now wording', () => {
    const hits = files(join(process.cwd(), 'src')).filter((path) => CART.test(readFileSync(path, 'utf8')))
    expect(hits).toEqual([])
  })
  it('the pattern does catch cart wording (so the check above cannot pass by mistake)', () => {
    for (const s of ['Add to cart', 'add-to-bag', 'Checkout', 'Buy now', 'shopping_cart']) expect(CART.test(s)).toBe(true)
    for (const s of ['Enquire on WhatsApp', 'Get a quote', 'Sell or trade your timepiece']) expect(CART.test(s)).toBe(false)
  })
})
