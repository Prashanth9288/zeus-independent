// A-2.8: the daily exchange-rate job and getRates() (contract C15). No database and no network: the rates table and
// the source are made-up stand-ins here; tests/integration/fx.int.test.ts runs the job on a real test database.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { runFxFetch } from '@/server/fx'
import { currentRates, STALE_AFTER_HOURS, type StoredRate, usableFetched } from '@/server/fx/rates'
import { ecbSource } from '@/server/fx/ecb'
import { approvedSource, type FetchedRate, type FxSource } from '@/server/fx/source'
import type { FxStore } from '@/server/fx/store'

const NOW = new Date('2026-12-22T06:00:00.000Z')
const later = (hours: number, from: Date = NOW) => new Date(from.getTime() + hours * 3_600_000)
const row = (currency: string, date: string, perUsd: number, confirmedAt: Date = NOW): StoredRate => ({
  currency,
  date,
  perUsd,
  confirmedAt,
})
const fetched = (currency: string, perUsd: number, date = '2026-12-22'): FetchedRate => ({ currency, date, perUsd })

function memoryStore(clock: () => Date = () => NOW) {
  const rows: StoredRate[] = []
  const store: FxStore = {
    read: async () => rows.map((kept) => ({ ...kept })),
    save: async ({ currency, date, perUsd }) => {
      const found = rows.find((kept) => kept.currency === currency && kept.date === date)
      if (found) Object.assign(found, { perUsd, confirmedAt: clock() })
      else rows.push({ currency, date, perUsd, confirmedAt: clock() })
    },
  }
  return { rows, store }
}

const working = (...rates: FetchedRate[]): FxSource => ({ name: 'made-up test source', fetchRates: async () => rates })
const blocked: FxSource = {
  name: 'made-up test source',
  fetchRates: async () => {
    throw new Error('https://rates.example.test/latest?key=made-up-secret answered 403')
  },
}

afterEach(() => vi.restoreAllMocks())

describe('currentRates: what getRates() answers from the stored rows', () => {
  it('with nothing stored there is only the US dollar, which is always 1 and never stale', () => {
    expect(currentRates([], NOW)).toEqual([{ currency: 'USD', perUsd: 1, date: '2026-12-22', stale: false }])
  })

  it('takes the latest dated rate of each currency, the US dollar first and then by code', () => {
    const rates = currentRates(
      [row('INR', '2026-12-22', 85), row('EUR', '2026-12-20', 0.91), row('EUR', '2026-12-22', 0.9), row('GBP', '2026-12-21', 0.78)],
      NOW,
    )
    expect(rates.map((rate) => [rate.currency, rate.perUsd, rate.date])).toEqual([
      ['USD', 1, '2026-12-22'],
      ['EUR', 0.9, '2026-12-22'],
      ['GBP', 0.78, '2026-12-21'],
      ['INR', 85, '2026-12-22'],
    ])
  })

  it('flags a rate stale once the source has not confirmed it for the stale period', () => {
    const rows = [row('EUR', '2026-12-22', 0.9)]
    const eur = (now: Date) => currentRates(rows, now).find((rate) => rate.currency === 'EUR')
    expect(eur(later(STALE_AFTER_HOURS - 1))?.stale).toBe(false)
    expect(eur(later(STALE_AFTER_HOURS + 1))?.stale).toBe(true)
  })

  it('goes by when the source confirmed it, not by the publishing date, so a weekend rate is not stale', () => {
    const rows = [row('EUR', '2026-12-18', 0.9, NOW)]
    expect(currentRates(rows, later(1))[1]).toMatchObject({ date: '2026-12-18', stale: false })
  })

  it('leaves out rows that cannot be used: a zero rate, a code that is not three capitals, a US dollar row', () => {
    const rates = currentRates(
      [row('EUR', '2026-12-22', 0), row('gbp', '2026-12-22', 0.78), row('USD', '2026-12-22', 1.4), row('INR', '', 85)],
      NOW,
    )
    expect(rates).toEqual([{ currency: 'USD', perUsd: 1, date: '2026-12-22', stale: false }])
  })
})

describe('usableFetched: what a source answer must be before it is stored', () => {
  it('keeps a dated, positive rate with a three-letter code', () => {
    const good = [fetched('EUR', 0.9), fetched('INR', 85, '2026-12-19')]
    expect(usableFetched(good, NOW)).toEqual(good)
  })

  it('drops everything else, so no undated or impossible rate is ever stored', () => {
    const bad = [
      fetched('EUR', 0),
      fetched('GBP', -1),
      fetched('INR', Number.NaN),
      fetched('JPY', Number.POSITIVE_INFINITY),
      fetched('eur', 0.9),
      fetched('EURO', 0.9),
      fetched('USD', 1),
      fetched('CHF', 0.88, ''),
      fetched('AED', 3.67, '22-12-2026'),
      fetched('SGD', 1.35, '2026-02-30'),
      fetched('HKD', 7.8, '2027-03-01'),
    ]
    expect(usableFetched(bad, NOW)).toEqual([])
  })

  // Issue 142, point R1. The longest normal gap is five days: at Easter the bank's file of Thursday is the newest one until
  // Tuesday afternoon.
  it('accepts a file five days old, and refuses an older one: the source is stuck', () => {
    const tuesday = new Date('2027-03-30T06:00:00.000Z')
    expect(usableFetched([fetched('INR', 85, '2027-03-25')], tuesday)).toHaveLength(1)
    expect(usableFetched([fetched('INR', 85, '2027-03-24')], tuesday)).toEqual([])
  })

  it('accepts tomorrow, because a source ahead of UTC has already started the next day', () => {
    expect(usableFetched([fetched('INR', 85, '2026-12-23')], NOW)).toHaveLength(1)
  })
})

describe('runFxFetch', () => {
  it('stores the dated rows and returns them fresh', async () => {
    const { rows, store } = memoryStore()
    const rates = await runFxFetch({ source: working(fetched('EUR', 0.9), fetched('INR', 85)), store, now: NOW })
    expect(rows.map((kept) => [kept.currency, kept.date, kept.perUsd])).toEqual([
      ['EUR', '2026-12-22', 0.9],
      ['INR', '2026-12-22', 85],
    ])
    expect(rates.map((rate) => [rate.currency, rate.stale])).toEqual([
      ['USD', false],
      ['EUR', false],
      ['INR', false],
    ])
  })

  it('with the source blocked it keeps the last dated rate and flags it stale', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { rows, store } = memoryStore()
    await runFxFetch({ source: working(fetched('EUR', 0.9)), store, now: NOW })
    const before = rows.map((kept) => ({ ...kept }))
    const rates = await runFxFetch({ source: blocked, store, now: later(1) })
    expect(rows).toEqual(before)
    expect(rates.find((rate) => rate.currency === 'EUR')).toEqual({ currency: 'EUR', perUsd: 0.9, date: '2026-12-22', stale: true })
    expect(rates.find((rate) => rate.currency === 'USD')?.stale).toBe(false)
    // The failure is said out loud, but never with the source's own message: an address can carry a key.
    expect(warned).toHaveBeenCalledTimes(1)
    expect(String(warned.mock.calls[0])).not.toContain('made-up-secret')
  })

  it('flags stale only the currency the source left out', async () => {
    const { store } = memoryStore()
    await runFxFetch({ source: working(fetched('EUR', 0.9), fetched('INR', 85)), store, now: NOW })
    const rates = await runFxFetch({ source: working(fetched('EUR', 0.92, '2026-12-23')), store, now: later(24) })
    expect(rates.map((rate) => [rate.currency, rate.date, rate.stale])).toEqual([
      ['USD', '2026-12-23', false],
      ['EUR', '2026-12-23', false],
      ['INR', '2026-12-22', true],
    ])
  })

  it('stores nothing from an answer with no usable rate, and flags what it has stale', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { rows, store } = memoryStore()
    await runFxFetch({ source: working(fetched('EUR', 0.9)), store, now: NOW })
    const rates = await runFxFetch({ source: working(fetched('EUR', 0)), store, now: later(1) })
    expect(rows).toHaveLength(1)
    expect(rates.find((rate) => rate.currency === 'EUR')?.stale).toBe(true)
  })

  it('does not confirm the rates of a source stuck at an old day (issue 142, point R1)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let now = NOW
    const { rows, store } = memoryStore(() => now)
    const stuck = working(fetched('EUR', 0.9))
    await runFxFetch({ source: stuck, store, now })
    now = later(6 * 24)
    const rates = await runFxFetch({ source: stuck, store, now })
    expect(rows).toMatchObject([{ date: '2026-12-22', confirmedAt: NOW }])
    expect(rates.find((rate) => rate.currency === 'EUR')).toMatchObject({ date: '2026-12-22', stale: true })
  })

  it('refuses while no source is approved (AP-21), without reading or storing anything', async () => {
    const store: FxStore = { read: vi.fn(), save: vi.fn() }
    await expect(runFxFetch({ source: null, store })).rejects.toThrow('AP-21')
    expect(store.read).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
  })

  it('uses the European Central Bank, the source the owner approved on 26 December 2026 (AP-21)', () => {
    expect(approvedSource()).toBe(ecbSource)
  })
})
