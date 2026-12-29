// A-2.8 on the disposable test database: the job stores dated rows in fx-rates, getRates() reads them back, and a
// blocked source loses nothing. The source and its numbers are made up; no rate service is called.
import config from '@payload-config'
import { getPayload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { AUDIT_SLUG } from '@/hooks/audit'
import { getRates, runFxFetch } from '@/server/fx'
import type { FxSource } from '@/server/fx/source'

const payload = await getPayload({ config })
const today = new Date().toISOString().slice(0, 10)

const source: FxSource = {
  name: 'made-up test source',
  fetchRates: async () => [
    { currency: 'EUR', date: today, perUsd: 0.9 },
    { currency: 'INR', date: today, perUsd: 85 },
  ],
}
const blocked: FxSource = {
  name: 'made-up test source',
  fetchRates: async () => {
    throw new Error('blocked')
  },
}

const stored = async () => (await payload.find({ collection: 'fx-rates', sort: 'currency', limit: 50, depth: 0 })).docs
const audited = async () =>
  (await payload.count({ collection: AUDIT_SLUG as never, where: { entity: { equals: 'fx-rates' } } })).totalDocs

// The tests run in order and share the rows: one day's life of the job.
describe('the daily exchange-rate job', () => {
  it('a run stores one dated row for each currency', async () => {
    await runFxFetch({ source })
    const rows = await stored()
    expect(rows.map((row) => [row.currency, row.date.slice(0, 10), row.perUsd, row.source])).toEqual([
      ['EUR', today, 0.9, 'made-up test source'],
      ['INR', today, 85, 'made-up test source'],
    ])
    expect(await audited()).toBe(2)
  })

  it('a second run the same day adds no row, marks the rates confirmed again and writes no new audit entry', async () => {
    const before = await stored()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await runFxFetch({ source })
    const after = await stored()
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id))
    for (const [index, row] of after.entries()) {
      expect(new Date(row.updatedAt).getTime()).toBeGreaterThan(new Date(before[index].updatedAt).getTime())
    }
    expect(await audited()).toBe(2)
  })

  it('getRates() reads them back, each with its date and not stale', async () => {
    expect(await getRates()).toEqual([
      { currency: 'USD', perUsd: 1, date: today, stale: false },
      { currency: 'EUR', perUsd: 0.9, date: today, stale: false },
      { currency: 'INR', perUsd: 85, date: today, stale: false },
    ])
  })

  it('with the source blocked the stored rows are left as they are and the rates come back stale', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const before = await stored()
    const rates = await runFxFetch({ source: blocked })
    expect(await stored()).toEqual(before)
    expect(rates.map((rate) => [rate.currency, rate.date, rate.stale])).toEqual([
      ['USD', today, false],
      ['EUR', today, true],
      ['INR', today, true],
    ])
  })
})

// Issue 142, point R2. The bank publishes about 29 currencies on each of about 21 days a month. A rate the owner typed in
// for a currency it does not publish has to survive those rows: an old rate is shown as stale, never lost without a word.
it('still reads a rate that was saved before three months of daily rows', async () => {
  const { pool } = payload.db as unknown as { pool: { query(sql: string): Promise<unknown> } }
  await pool.query(
    `insert into fx_rates (currency, date, per_usd, source)
     select 'Q' || chr(65 + n / 26) || chr(65 + n % 26), now() - d * interval '1 day', 2, 'made-up test source'
     from generate_series(0, 28) n, generate_series(0, 63) d`,
  )
  await pool.query(
    `insert into fx_rates (currency, date, per_usd, source, updated_at)
     values ('AED', now() - interval '90 days', 3.67, 'typed in by the owner', now() - interval '90 days')`,
  )
  const rates = await getRates()
  expect(rates.find((rate) => rate.currency === 'AED')).toMatchObject({ perUsd: 3.67, stale: true })
  expect(rates.filter((rate) => rate.currency.startsWith('Q'))).toHaveLength(29)
})
