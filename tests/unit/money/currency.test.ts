// A-2.9 (PRD PUB-8): the currency rules, with no React, no browser and no database.
import { describe, expect, it } from 'vitest'

import { currencyForLocale, formatMoney, offeredRates, type Rate, shownCurrency } from '@/domain/currency'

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
    ['en', 'USD'],
    ['ja-JP', 'USD'], // yen has no stored rate here
    ['not a locale', 'USD'],
    ['', 'USD'],
  ])('%j gives %s', (locale, currency) => {
    expect(currencyForLocale(locale, OFFERED)).toBe(currency)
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
