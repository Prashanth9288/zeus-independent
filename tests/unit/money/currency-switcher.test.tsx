// @vitest-environment jsdom
// A-2.9 (PRD PUB-8, contract C15): the currency selector and the Money display, with made-up rates.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Rate } from '@/domain/currency'
import { currentCurrency, CurrencySwitcher, Money, useMoneyText } from '@/features/currency-switcher'
import { CurrencyProvider } from '@/features/currency-switcher/CurrencyProvider'
import { CurrencyRates } from '@/features/currency-switcher/CurrencyRates'

const { track, getRates } = vi.hoisted(() => ({ track: vi.fn(), getRates: vi.fn() }))
vi.mock('@/lib/analytics', () => ({ track }))
vi.mock('@/server/fx', () => ({ getRates }))
vi.mock('next/cache', () => ({ unstable_cache: (read: () => unknown) => read }))

const RATES: Rate[] = [
  { currency: 'USD', perUsd: 1, date: '2026-12-23', stale: false },
  { currency: 'EUR', perUsd: 0.9, date: '2026-12-22', stale: false },
  { currency: 'INR', perUsd: 85, date: '2026-12-21', stale: false },
]

const language = vi.spyOn(window.navigator, 'language', 'get')

beforeEach(() => {
  language.mockReturnValue('en-US')
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  track.mockClear()
  getRates.mockReset()
})

function Prices({ rates = RATES }: { rates?: Rate[] }) {
  return (
    <CurrencyProvider rates={rates}>
      <CurrencySwitcher />
      <p data-testid="retail">
        <Money usd={10000} />
      </p>
      <p data-testid="estimate">
        <Money usd={2000} />
      </p>
      <p data-testid="blank">
        <Money usd={null} />
      </p>
    </CurrencyProvider>
  )
}

const text = (id: string) => screen.getByTestId(id).textContent!.replace(/\s/g, ' ')
const prices = () => [text('retail'), text('estimate')]
const picker = () => screen.getByRole('combobox', { name: 'Currency' }) as HTMLSelectElement
const choose = (currency: string) => fireEvent.change(picker(), { target: { value: currency } })

describe('with no stored rates', () => {
  it('there is nothing to choose: US dollars, and a line that says so', () => {
    language.mockReturnValue('en-IN')
    render(<Prices rates={[]} />)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText(/US dollars/)).toBeTruthy()
    expect(prices()).toEqual(['USD 10,000', 'USD 2,000'])
  })
})

describe('with stored rates', () => {
  it('the server sends US dollars, whoever is visiting', () => {
    language.mockReturnValue('en-IN')
    const html = renderToStaticMarkup(<Prices />)
    expect(html).toMatch(/USD\s10,000/)
    expect(html).not.toMatch(/INR\s/)
  })

  it("starts in the currency of the visitor's locale and shows the date of the rate", () => {
    language.mockReturnValue('en-IN')
    render(<Prices />)
    expect(picker().value).toBe('INR')
    expect(prices()).toEqual(['INR 850,000', 'INR 170,000'])
    expect(screen.getByText(/21 December 2026/)).toBeTruthy()
    expect(track).not.toHaveBeenCalled()
  })

  it('offers US dollars and each stored currency', () => {
    render(<Prices />)
    expect([...picker().options].map((o) => o.value)).toEqual(['USD', 'EUR', 'INR'])
  })

  it('changing the currency changes every price, shows that rate date and fires zi_currency_change once', () => {
    render(<Prices />)
    expect(prices()).toEqual(['USD 10,000', 'USD 2,000'])
    choose('EUR')
    expect(prices()).toEqual(['EUR 9,000', 'EUR 1,800'])
    expect(screen.getByText(/22 December 2026/)).toBeTruthy()
    expect(track.mock.calls).toEqual([['zi_currency_change', { currency: 'EUR' }]])
    expect(currentCurrency()).toBe('EUR')
  })

  it('a blank price stays blank in any currency', () => {
    render(<Prices />)
    choose('INR')
    expect(text('blank')).toBe('')
  })

  it('keeps the choice on the next page, over the locale', () => {
    render(<Prices />)
    choose('EUR')
    cleanup()
    expect(currentCurrency()).toBe('USD')
    track.mockClear()
    language.mockReturnValue('en-IN')
    render(<Prices />)
    expect(prices()).toEqual(['EUR 9,000', 'EUR 1,800'])
    expect(track).not.toHaveBeenCalled()
  })

  it('a stored currency that is no longer offered gives way to the locale', () => {
    window.localStorage.setItem('zi-currency', 'GBP')
    language.mockReturnValue('en-IN')
    render(<Prices />)
    expect(picker().value).toBe('INR')
  })

  it('still changes currency when the browser will not store anything', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    try {
      render(<Prices />)
      choose('EUR')
      expect(prices()).toEqual(['EUR 9,000', 'EUR 1,800'])
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })

  it('calls a converted price approximate and names the bank the rate comes from (AP-21)', () => {
    language.mockReturnValue('en-IN')
    render(<Prices />)
    const line = screen.getByText(/21 December 2026/).textContent
    expect(line).toMatch(/approximate/i)
    expect(line).toContain('European Central Bank')
    choose('USD')
    expect(screen.queryByText(/approximate/i)).toBeNull()
  })

  it('says when the rate is the last one that could be read', () => {
    language.mockReturnValue('en-IN')
    render(<Prices rates={RATES.map((r) => (r.currency === 'INR' ? { ...r, stale: true } : r))} />)
    expect(screen.getByText(/last rate we could get/)).toBeTruthy()
  })
})

describe('useMoneyText, for a price inside a plain string such as a chart label', () => {
  function Label() {
    const money = useMoneyText()
    return <span role="img" aria-label={`2025 ${money(10000)}`} />
  }
  const label = () => screen.getByRole('img').getAttribute('aria-label')!.replace(/\s/g, ' ')

  it('follows the chosen currency', () => {
    render(
      <CurrencyProvider rates={RATES}>
        <CurrencySwitcher />
        <Label />
      </CurrencyProvider>,
    )
    expect(label()).toBe('2025 USD 10,000')
    choose('INR')
    expect(label()).toBe('2025 INR 850,000')
  })

  it('writes US dollars with no provider around it', () => {
    render(<Label />)
    expect(label()).toBe('2025 USD 10,000')
  })

  it.each([null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1])(
    'writes nothing for %s, as Money does: a blank price stays blank',
    (usd) => {
      function Amount() {
        const money = useMoneyText()
        return <p data-testid="amount">{money(usd)}</p>
      }
      render(
        <CurrencyProvider rates={RATES}>
          <Amount />
        </CurrencyProvider>,
      )
      expect(screen.getByTestId('amount').textContent).toBe('')
    },
  )
})

// Every export of a 'use server' file is a public POST endpoint, so this one stays at a single export with no input.
describe('load-rates.ts, the one Server Action of the feature', () => {
  it('exports only loadRates, which takes no arguments', async () => {
    const actions = await import('@/features/currency-switcher/load-rates')
    expect(Object.keys(actions)).toEqual(['loadRates'])
    expect(actions.loadRates.length).toBe(0)
  })
})

describe('the feature can be imported by code that runs in the browser', () => {
  it("only a 'use server' file imports server code, so the database code never reaches the browser", () => {
    const folder = join(process.cwd(), 'src', 'features', 'currency-switcher')
    const offenders = readdirSync(folder).filter((name) => {
      const code = readFileSync(join(folder, name), 'utf8')
      return /from '@\/server\//.test(code) && !code.startsWith("'use server'")
    })
    expect(offenders).toEqual([])
  })
})

describe('CurrencyRates, the block the layout mounts', () => {
  it('reads the stored rates and hands them to the prices inside it', async () => {
    getRates.mockResolvedValue(RATES)
    language.mockReturnValue('en-IN')
    render(await CurrencyRates({ children: <p data-testid="retail">{<Money usd={10000} />}</p> }))
    expect(text('retail')).toBe('INR 850,000')
  })

  it('leaves the page in US dollars when the rates cannot be read, and logs no detail of the failure', async () => {
    getRates.mockRejectedValue(new Error('cannot connect to secret-host'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      language.mockReturnValue('en-IN')
      render(await CurrencyRates({ children: <p data-testid="retail">{<Money usd={10000} />}</p> }))
      expect(text('retail')).toBe('USD 10,000')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-host')
    } finally {
      warn.mockRestore()
    }
  })
})
