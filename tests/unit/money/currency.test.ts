// A-2.9 (PRD PUB-8): the currency rules, with no React, no browser and no database.
import { describe, expect, it } from 'vitest'

import { currencyForLocale, formatMoney, OFFERED_CURRENCIES, offeredRates, type Rate, shownCurrency } from '@/domain/currency'

const rate = (currency: string, perUsd = 1, date = '2026-12-23'): Rate => ({ currency, perUsd, date, stale: false })
// Intl puts a non-breaking space between the code and the number.
const plain = (text: string) => text.replace(/\s/g, ' ')

const OFFERED = [rate('EUR', 0.9), rate('GBP', 0.8), rate('INR', 85)]

describe('offeredRates', () => {
  it('offers a currency only with a dated, usable rate, and US dollars are not a conversion', () => {
    const rows = [
      rate('USD'),
      rate('INR', 85),
      rate('EUR', 0.9, ''),
      rate('CHF', 0.8, 'yesterday'),
      rate('GBP', 0),
      rate('JPY', Number.NaN),
      rate('rupees', 85),
    ]
    expect(offeredRates(rows).map((r) => r.currency)).toEqual(['INR'])
  })

  it('offers only a currency of the fixed list, so an enquiry click is never refused for its currency (issue 119)', () => {
    expect(offeredRates([rate('XYZ', 2), rate('INR', 85)]).map((r) => r.currency)).toEqual(['INR'])
  })
})

describe('OFFERED_CURRENCIES', () => {
  it('starts with US dollars, then every other code once and in order', () => {
    const [first, ...others] = OFFERED_CURRENCIES
    expect(first).toBe('USD')
    expect(others).toEqual([...new Set(others)].sort())
    expect(others).not.toContain('USD')
    expect(OFFERED_CURRENCIES.every((code) => /^[A-Z]{3}$/.test(code))).toBe(true)
  })

  // The bank's list as read on 28 December 2026: the owner approved every currency it publishes (AP-21).
  it.each(
    'EUR JPY CZK DKK GBP HUF PLN RON SEK CHF ISK NOK TRY AUD BRL CAD CNY HKD IDR ILS INR KRW MXN MYR NZD PHP SGD THB ZAR'.split(' '),
  )('has %s, which the European Central Bank publishes', (code) => {
    expect(OFFERED_CURRENCIES).toContain(code)
  })
})

describe('formatMoney', () => {
  it('writes US dollars exactly as before when there is no rate', () => {
    expect(plain(formatMoney(12345, null))).toBe('USD 12,345')
  })
  it('converts from US dollars, in whole units, with the currency code', () => {
    expect(plain(formatMoney(12345, rate('INR', 85.25)))).toBe('INR 1,052,411')
    expect(plain(formatMoney(100, rate('EUR', 0.9)))).toBe('EUR 90')
    expect(plain(formatMoney(10, rate('JPY', 150.4)))).toBe('JPY 1,504')
  })
})

describe('currencyForLocale', () => {
  it.each([
    ['en-IN', 'INR'],
    ['hi', 'INR'],
    ['de-DE', 'EUR'],
    ['fr', 'EUR'],
    ['bg-BG', 'EUR'],
    ['en-GB', 'GBP'],
    ['en-US', 'USD'],
    ['cs-CZ', 'USD'], // koruna has no stored rate here
    ['en', 'USD'],
    ['ja-JP', 'USD'], // yen has no stored rate here
    ['not a locale', 'USD'],
    ['', 'USD'],
  ])('%j gives %s', (locale, currency) => {
    expect(currencyForLocale(locale, OFFERED)).toBe(currency)
  })
})

describe('currencyForLocale, the currencies added with the European Central Bank', () => {
  it.each([
    ['cs-CZ', 'CZK'],
    ['hu-HU', 'HUF'],
    ['ro-RO', 'RON'],
    ['is-IS', 'ISK'],
  ])('%j gives %s once it has a rate', (locale, currency) => {
    expect(currencyForLocale(locale, [rate(currency, 20)])).toBe(currency)
  })
})

describe('shownCurrency', () => {
  it('is US dollars until the browser is known, which is what the server sends', () => {
    expect(shownCurrency(null, undefined, OFFERED)).toBe('USD')
    expect(shownCurrency('INR', undefined, OFFERED)).toBe('USD')
  })
  it("prefers the visitor's own choice, US dollars included", () => {
    expect(shownCurrency('EUR', 'en-IN', OFFERED)).toBe('EUR')
    expect(shownCurrency('USD', 'en-IN', OFFERED)).toBe('USD')
  })
  it('falls back to the locale when the stored choice is no longer offered', () => {
    expect(shownCurrency('CHF', 'en-IN', OFFERED)).toBe('INR')
  })
})
