import { describe, expect, it } from 'vitest'

import { quoteRetentionCommand, readQuoteRetentionSettings, runQuoteRetention } from '@/server/leads/quote-retention'
import { RETENTION_HARD_MAX, RETENTION_MIN_DAYS } from '@/server/leads/retention'

// B-6.12 (LEAD-4, AP-25): a quote-form lead older than the retention period is deleted or made anonymous; a dry run
// changes nothing, a younger lead and every enquiry or sell click are never touched, and only counts are logged.
const NOW = new Date('2027-03-01T00:00:00.000Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()

type Row = { id: number; type: string; createdAt: string; name: string | null; whatsapp: string | null; email: string | null; contact: string | null; country?: string }

/** A stand-in for the three Payload calls the job makes. `honest: false` answers like a wrong query: every row. */
function fakePayload(
  rows: Row[],
  { honest = true, failOn = new Set<number>(), ignoreLimit = false }: { honest?: boolean; failOn?: Set<number>; ignoreLimit?: boolean } = {},
) {
  const table = new Map(rows.map((row) => [row.id, { ...row }]))
  const calls: { method: string; argument: unknown }[] = []
  const payload = {
    async find(args: { where: unknown; limit: number }) {
      calls.push({ method: 'find', argument: args })
      const cutoff = JSON.stringify(args.where).match(/"less_than":"([^"]+)"/)?.[1] ?? ''
      const docs = [...table.values()]
        .filter((row) => !honest || (row.type === 'quote' && row.createdAt < cutoff && holdsDetails(row)))
        .slice(0, ignoreLimit ? undefined : args.limit)
      return { docs }
    },
    async delete(args: { id: number }) {
      calls.push({ method: 'delete', argument: args.id })
      if (failOn.has(args.id)) throw new Error('database unavailable')
      table.delete(args.id)
      return {}
    },
    async update(args: { id: number; data: Partial<Row> }) {
      calls.push({ method: 'update', argument: args })
      if (failOn.has(args.id)) throw new Error('database unavailable')
      table.set(args.id, { ...(table.get(args.id) as Row), ...args.data })
      return {}
    },
  }
  return { payload: payload as never, table, calls }
}

const holdsDetails = (row: Row) => [row.name, row.whatsapp, row.email, row.contact].some((value) => value !== null)

const quote = (id: number, days: number, extra: Partial<Row> = {}): Row => ({
  id,
  type: 'quote',
  createdAt: ago(days),
  name: 'Test Visitor',
  whatsapp: '+15550100123',
  email: 'visitor@example.test',
  contact: null,
  country: 'AE',
  ...extra,
})

const quiet = () => {}

describe('runQuoteRetention', () => {
  it('a dry run counts what is due and changes nothing', async () => {
    const { payload, table, calls } = fakePayload([quote(1, 400), quote(2, 10)])
    const lines: string[] = []
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: false, action: 'delete', maxPerRun: 50, log: (l) => lines.push(l) })
    expect(report).toMatchObject({ mode: 'dry-run', due: 1, done: 0 })
    expect(calls.map((call) => call.method)).toEqual(['find'])
    expect(table.size).toBe(2)
    expect(lines.join('\n')).toContain('dry run')
  })

  it('deletes a lead older than the period and never touches a younger one', async () => {
    const { payload, table } = fakePayload([quote(1, 400), quote(2, 364), quote(3, 366)])
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'delete', maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ due: 2, done: 2 })
    expect([...table.keys()]).toEqual([2])
  })

  it('anonymising empties the contact details and keeps the count', async () => {
    const { payload, table } = fakePayload([quote(1, 400)])
    await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'anonymise', maxPerRun: 50, log: quiet })
    expect(table.get(1)).toMatchObject({ type: 'quote', country: 'AE', name: null, whatsapp: null, email: null, contact: null })
  })

  it('never touches an enquiry or sell click, or a young lead, even when the query returns them', async () => {
    const { payload, calls } = fakePayload(
      [quote(1, 900, { type: 'enquiry' }), quote(2, 900, { type: 'sell' }), quote(3, 5), quote(4, 900, { createdAt: 'garbage' }), quote(5, 900)],
      { honest: false },
    )
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 30, apply: true, action: 'delete', maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ skippedNotQuote: 2, skippedTooYoung: 2, done: 1 })
    expect(calls.filter((call) => call.method === 'delete').map((call) => call.argument)).toEqual([5])
  })

  it('asks only for quote rows past the cut-off that still hold a detail, at most the fixed number', async () => {
    const { payload, calls, table } = fakePayload(Array.from({ length: 9 }, (_, i) => quote(i + 1, 400)))
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'delete', maxPerRun: 4, log: quiet })
    expect(report).toMatchObject({ done: 4, reachedMax: true })
    expect(table.size).toBe(5)
    expect(calls[0].argument).toMatchObject({
      collection: 'leads',
      limit: 4,
      overrideAccess: true,
      where: {
        and: [
          { type: { equals: 'quote' } },
          { createdAt: { less_than: ago(365) } },
          { or: [{ name: { exists: true } }, { whatsapp: { exists: true } }, { email: { exists: true } }, { contact: { exists: true } }] },
        ],
      },
    })
  })

  it('still finds an old lead that has lost its name but keeps an email, and an anonymised one is not found again', async () => {
    const { payload, table } = fakePayload([quote(1, 400, { name: null, whatsapp: null })])
    const first = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'anonymise', maxPerRun: 50, log: quiet })
    expect(first).toMatchObject({ due: 1, done: 1 })
    expect(table.get(1)).toMatchObject({ email: null })
    const again = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'anonymise', maxPerRun: 50, log: quiet })
    expect(again).toMatchObject({ listed: 0, due: 0, done: 0 })
  })

  it('never handles more than the maximum, even when the database answers with more rows', async () => {
    const { payload, table } = fakePayload(Array.from({ length: 9 }, (_, i) => quote(i + 1, 400)), { ignoreLimit: true })
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'delete', maxPerRun: 3, log: quiet })
    expect(report).toMatchObject({ listed: 3, done: 3, reachedMax: true })
    expect(table.size).toBe(6)
  })

  it('stops at the first error instead of trying every other row, and fails the run', async () => {
    const { payload, table, calls } = fakePayload([quote(1, 400), quote(2, 400)], { failOn: new Set([1]) })
    const report = await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'delete', maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ done: 0, failed: 1, stopped: true })
    expect(calls.filter((call) => call.method === 'delete')).toHaveLength(1)
    expect([...table.keys()]).toEqual([1, 2])
    const fake = fakePayload([quote(1, 400)], { failOn: new Set([1]) })
    const env = { ZI_QUOTE_RETENTION: 'on', ZI_QUOTE_RETENTION_DAYS: '365', ZI_QUOTE_RETENTION_ACTION: 'delete' }
    expect(await quoteRetentionCommand(['--apply'], env, { getPayload: async () => fake.payload, now: () => NOW, log: quiet })).toBe(1)
  })

  it('refuses a period, maximum or action it cannot trust, before reading anything', async () => {
    const { payload, calls } = fakePayload([quote(1, 400)])
    const run = (periodDays: number, maxPerRun: number, action = 'delete') =>
      runQuoteRetention({ payload, now: () => NOW, periodDays, apply: true, action: action as 'delete', maxPerRun, log: quiet })
    await expect(run(0, 5)).rejects.toThrow('period')
    await expect(run(RETENTION_MIN_DAYS - 1, 5)).rejects.toThrow('period')
    await expect(run(365, RETENTION_HARD_MAX + 1)).rejects.toThrow('maximum')
    await expect(run(365, 5, 'erase')).rejects.toThrow('action')
    expect(calls).toEqual([])
  })

  it('logs counts only', async () => {
    const { payload } = fakePayload([quote(4242, 400)])
    const lines: string[] = []
    await runQuoteRetention({ payload, now: () => NOW, periodDays: 365, apply: true, action: 'delete', maxPerRun: 50, log: (l) => lines.push(l) })
    for (const secret of ['4242', 'Test Visitor', '+15550100123', 'visitor@example.test']) expect(lines.join('\n')).not.toContain(secret)
  })
})

describe('readQuoteRetentionSettings and quoteRetentionCommand', () => {
  const env = { ZI_QUOTE_RETENTION: 'on', ZI_QUOTE_RETENTION_DAYS: '365', ZI_QUOTE_RETENTION_ACTION: 'delete' }

  it('is off until the owner gives the period, the action and the schedule (AP-25)', () => {
    expect(readQuoteRetentionSettings({})).toEqual({ on: false, reason: 'the quote retention job is switched off (ZI_QUOTE_RETENTION)' })
    expect(readQuoteRetentionSettings({ ...env, ZI_QUOTE_RETENTION_ACTION: '' })).toMatchObject({ on: false })
    expect(readQuoteRetentionSettings({ ...env, ZI_QUOTE_RETENTION_DAYS: '0' })).toMatchObject({ on: false })
    expect(readQuoteRetentionSettings({ ...env, ZI_QUOTE_RETENTION_DAYS: '29' })).toMatchObject({ on: false })
    expect(readQuoteRetentionSettings(env)).toEqual({ on: true, periodDays: 365, maxPerRun: 50, action: 'delete' })
  })

  it('is a dry run unless --apply is given; switched off it never opens the database', async () => {
    const fake = fakePayload([quote(1, 400)])
    let opened = 0
    const getPayload = async () => {
      opened++
      return fake.payload
    }
    expect(await quoteRetentionCommand([], env, { getPayload, now: () => NOW, log: quiet })).toBe(0)
    expect(fake.table.size).toBe(1)
    expect(await quoteRetentionCommand(['--apply'], env, { getPayload, now: () => NOW, log: quiet })).toBe(0)
    expect(fake.table.size).toBe(0)
    opened = 0
    expect(await quoteRetentionCommand(['--apply'], { ...env, ZI_QUOTE_RETENTION: 'off' }, { getPayload, now: () => NOW, log: quiet })).toBe(3)
    expect(await quoteRetentionCommand(['--force'], env, { getPayload, now: () => NOW, log: quiet })).toBe(2)
    expect(opened).toBe(0)
  })
})
