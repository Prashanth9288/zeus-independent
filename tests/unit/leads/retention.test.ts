import { describe, expect, it } from 'vitest'

import { CustomerStoreError, LEAD_TAG } from '@/server/leads/customers'
import {
  RETENTION_HARD_MAX,
  RETENTION_MAX_PAGES,
  RETENTION_MIN_DAYS,
  readRetentionSettings,
  retentionCommand,
  runCustomerRetention,
} from '@/server/leads/retention'

import { createFakeCustomerStore, type FakeCustomer } from './fake-customer-store'

// B-5.8 (LEAD-3, AP-25, AP-36): customer details older than the retention period are deleted by one scheduled job.
// It touches only customers tagged zi-lead, never a buyer or a customer with a store account, changes nothing unless
// --apply is given, handles at most a fixed number per run and logs counts only (never a name, number or email).
const NOW = new Date('2027-03-01T00:00:00.000Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
const customer = (id: number, days: number, extra: Partial<FakeCustomer> = {}): FakeCustomer => ({
  id: `gid://shopify/Customer/${id}`,
  tags: [LEAD_TAG],
  createdAt: ago(days),
  numberOfOrders: 0,
  hasAccount: false,
  ...extra,
})
const quiet = () => {}

function logger() {
  const lines: string[] = []
  return { lines, log: (line: string) => lines.push(line) }
}
const deletes = (calls: { method: string; argument: unknown }[]) => calls.filter((c) => c.method === 'delete').map((c) => c.argument)

describe('runCustomerRetention', () => {
  it('a dry run lists what is due and changes nothing', async () => {
    const { store, calls, rows } = createFakeCustomerStore([customer(1, 400), customer(2, 10)])
    const { log, lines } = logger()
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: false, maxPerRun: 50, log })
    expect(report).toMatchObject({ mode: 'dry-run', due: 1, deleted: 0, refused: 0, failed: 0 })
    expect(deletes(calls)).toEqual([])
    expect(rows.size).toBe(2)
    expect(lines.join('\n')).toContain('dry run')
  })

  it('with apply deletes a lead older than the period and never touches a younger one', async () => {
    const { store, rows } = createFakeCustomerStore([customer(1, 400), customer(2, 364), customer(3, 366)])
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ mode: 'apply', due: 2, deleted: 2 })
    expect([...rows.keys()]).toEqual(['gid://shopify/Customer/2'])
  })

  it('never touches a customer without the zi-lead tag, even when the store returns one', async () => {
    const { store, rows, calls } = createFakeCustomerStore(
      [customer(1, 900, { tags: ['vip'] }), customer(2, 900, { tags: ['zi-lead-old', 'newsletter'] }), customer(3, 900)],
      { honest: false },
    )
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 30, apply: true, maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ skippedNotTagged: 2, deleted: 1 })
    expect(deletes(calls)).toEqual(['gid://shopify/Customer/3'])
    expect(rows.has('gid://shopify/Customer/1')).toBe(true)
    expect(rows.has('gid://shopify/Customer/2')).toBe(true)
  })

  it('checks the age itself, so a wrong search never removes a young lead or one without a readable date', async () => {
    const { store, rows } = createFakeCustomerStore([customer(1, 5), customer(2, 5, { createdAt: 'not a date' })], { honest: false })
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 30, apply: true, maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ skippedTooYoung: 1, skippedNoDate: 1, deleted: 0 })
    expect(rows.size).toBe(2)
  })

  it('leaves a buyer or a customer with a store account for the owner, even when the store returns them', async () => {
    const { store, rows, calls } = createFakeCustomerStore(
      [customer(1, 400, { numberOfOrders: 2 }), customer(2, 400, { hasAccount: true }), customer(3, 400, { numberOfOrders: Infinity })],
      { honest: false },
    )
    const { log, lines } = logger()
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 50, log })
    expect(report).toMatchObject({ skippedCustomer: 3, deleted: 0 })
    expect(deletes(calls)).toEqual([])
    expect(rows.size).toBe(3)
    expect(lines.join('\n')).toContain('orders or a store account')
  })

  it('reports a refused delete, leaves it as it is and fails the run so the schedule shows it', async () => {
    const { store, rows } = createFakeCustomerStore([customer(1, 400)], { refuseDelete: new Set(['gid://shopify/Customer/1']) })
    const { log, lines } = logger()
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 50, log })
    expect(report).toMatchObject({ refused: 1, deleted: 0 })
    expect(rows.size).toBe(1)
    expect(lines.join('\n')).toContain('refused')
  })

  it('handles at most the fixed number of customers per run, even when the store sends more', async () => {
    const many = Array.from({ length: 12 }, (_, index) => customer(index + 1, 400))
    const { store, rows, calls } = createFakeCustomerStore(many, { honest: false })
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 5, log: quiet })
    expect(report).toMatchObject({ deleted: 5, reachedMax: true })
    expect(deletes(calls)).toHaveLength(5)
    expect(calls.find((call) => call.method === 'listTagged')?.argument).toMatchObject({ tag: 'zi-lead', first: 5 })
    expect(rows.size).toBe(7)
  })

  it('pages past customers it leaves alone, so they never stop the job from reaching newer due leads', async () => {
    const buyers = Array.from({ length: 5 }, (_, i) => customer(i + 1, 900, { numberOfOrders: 1 }))
    const due = [customer(11, 500), customer(12, 500), customer(13, 500)]
    // A search that wrongly returns the buyers first, oldest first, in pages of `first`.
    const { store, rows } = createFakeCustomerStore([...buyers, ...due], { honest: false, pageSize: 4 })
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 5, log: quiet })
    expect(report).toMatchObject({ skippedCustomer: 5, deleted: 3 })
    for (const id of ['gid://shopify/Customer/11', 'gid://shopify/Customer/12', 'gid://shopify/Customer/13']) expect(rows.has(id)).toBe(false)
    expect(rows.size).toBe(5)
  })

  it('reads no more than its page limit in one run', async () => {
    const buyers = Array.from({ length: 40 }, (_, i) => customer(i + 1, 900, { numberOfOrders: 1 }))
    const { store, calls } = createFakeCustomerStore(buyers, { honest: false, pageSize: 2 })
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: false, maxPerRun: 2, log: quiet })
    expect(calls.filter((call) => call.method === 'listTagged')).toHaveLength(RETENTION_MAX_PAGES)
    expect(report.skippedCustomer).toBe(2 * RETENTION_MAX_PAGES)
  })

  it('stops at the first error from Shopify instead of trying every other customer', async () => {
    const { store, calls } = createFakeCustomerStore([customer(1, 400), customer(2, 400), customer(3, 400)])
    store.delete = async (id) => {
      calls.push({ method: 'delete', argument: id })
      throw new CustomerStoreError('Shopify refused the customer token.')
    }
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 50, log: quiet })
    expect(report).toMatchObject({ failed: 1, deleted: 0, stopped: true })
    expect(deletes(calls)).toHaveLength(1)
  })

  it('still logs its counts and fails the run when reading a later page fails', async () => {
    const { store, calls } = createFakeCustomerStore([customer(1, 400), customer(2, 400), customer(3, 400)], { pageSize: 1 })
    const list = store.listTagged.bind(store)
    let reads = 0
    store.listTagged = async (tag, options) => {
      reads++
      if (reads === 2) throw new CustomerStoreError('Shopify could not be reached.')
      return list(tag, options)
    }
    const { lines, log } = logger()
    const report = await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 50, log })
    expect(report).toMatchObject({ deleted: 1, failed: 1, stopped: true })
    expect(deletes(calls)).toHaveLength(1)
    expect(lines.join('\n')).toMatch(/deleted 1/)
  })

  it('refuses a period or a maximum it cannot trust, before reading anything', async () => {
    const { store, calls } = createFakeCustomerStore([customer(1, 400)])
    const run = (periodDays: number, maxPerRun: number) => runCustomerRetention({ store, now: () => NOW, periodDays, apply: true, maxPerRun, log: quiet })
    await expect(run(0, 5)).rejects.toThrow('period')
    await expect(run(RETENTION_MIN_DAYS - 1, 5)).rejects.toThrow('period')
    await expect(run(Number.NaN, 5)).rejects.toThrow('period')
    await expect(run(365, 0)).rejects.toThrow('maximum')
    await expect(run(365, RETENTION_HARD_MAX + 1)).rejects.toThrow('maximum')
    expect(calls).toEqual([])
  })

  it('logs counts only, never an id, a name, a number or an email', async () => {
    const { store } = createFakeCustomerStore([
      customer(77, 400, { fields: { firstName: 'Test Visitor', email: 'visitor@example.test', phone: '+447700900123', tags: [LEAD_TAG], consentAt: ago(400), note: '' } }),
    ])
    const { log, lines } = logger()
    await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: true, maxPerRun: 5, log })
    const text = lines.join('\n')
    for (const secret of ['Customer/77', 'Test Visitor', 'visitor@example.test', '+447700900123']) expect(text).not.toContain(secret)
  })

  it('a dry run never says the next run continues', async () => {
    const { store } = createFakeCustomerStore(Array.from({ length: 3 }, (_, i) => customer(i + 1, 400)))
    const { log, lines } = logger()
    await runCustomerRetention({ store, now: () => NOW, periodDays: 365, apply: false, maxPerRun: 2, log })
    expect(lines.join('\n')).not.toContain('next run')
  })
})

describe('readRetentionSettings', () => {
  const env = {
    ZI_LEAD_RETENTION: 'dev',
    ZI_LEAD_RETENTION_DAYS: '365',
    ZI_LEAD_RETENTION_SHOP: 'zi-dev.myshopify.com',
    ZI_LEAD_RETENTION_TOKEN: 'test-retention-token-not-real',
    SHOPIFY_DEV_SHOP: 'zi-dev.myshopify.com',
    SHOPIFY_SHOP: 'zi-live.myshopify.com',
  }

  it('is off until the owner gives the period and the schedule (AP-25, AP-36)', () => {
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION: '' })).toEqual({ on: false, reason: 'the retention job is switched off (ZI_LEAD_RETENTION)' })
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION: 'on' })).toEqual({ on: false, reason: 'ZI_LEAD_RETENTION must be off, dev or live' })
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION_DAYS: '' })).toEqual({
      on: false,
      reason: `ZI_LEAD_RETENTION_DAYS must be a whole number of days from ${RETENTION_MIN_DAYS} to 3650`,
    })
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION_DAYS: '1' })).toMatchObject({ on: false })
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION_MAX: '500' })).toEqual({
      on: false,
      reason: `ZI_LEAD_RETENTION_MAX must be a whole number from 1 to ${RETENTION_HARD_MAX}`,
    })
    expect(readRetentionSettings(env)).toEqual({
      on: true,
      periodDays: 365,
      maxPerRun: 50,
      shop: 'zi-dev.myshopify.com',
      token: 'test-retention-token-not-real',
    })
  })

  it('has its own credential, apart from the one that saves leads', () => {
    const { ZI_LEAD_RETENTION_TOKEN: _token, ...withoutToken } = env
    const settings = readRetentionSettings({ ...withoutToken, SHOPIFY_LEADS_CUSTOMER_TOKEN: 'intake-token-not-real', ZI_LEADS_SHOPIFY: 'dev' })
    expect(settings).toEqual({ on: false, reason: 'ZI_LEAD_RETENTION_TOKEN is missing' })
    expect(readRetentionSettings({ ...env, ZI_LEADS_SHOPIFY: 'off' })).toMatchObject({ on: true })
  })

  it('refuses the intake token as its own, so the website never holds a token that deletes customers', () => {
    const same = { ...env, SHOPIFY_LEADS_CUSTOMER_TOKEN: env.ZI_LEAD_RETENTION_TOKEN }
    const settings = readRetentionSettings(same)
    expect(settings).toMatchObject({ on: false })
    expect(JSON.stringify(settings)).not.toContain(env.ZI_LEAD_RETENTION_TOKEN as string)
  })

  it('in dev mode reaches only the dev store, and fails closed when the stores are not named', () => {
    expect(readRetentionSettings({ ...env, ZI_LEAD_RETENTION_SHOP: 'zi-live.myshopify.com' })).toMatchObject({ on: false })
    const { SHOPIFY_DEV_SHOP: _dev, ...noDev } = env
    expect(readRetentionSettings(noDev)).toMatchObject({ on: false })
    expect(readRetentionSettings({ ...env, SHOPIFY_DEV_SHOP: 'zi-live.myshopify.com', ZI_LEAD_RETENTION_SHOP: 'zi-live.myshopify.com' })).toMatchObject({
      on: false,
    })
  })
})

describe('retentionCommand', () => {
  const env = {
    ZI_LEAD_RETENTION: 'dev',
    ZI_LEAD_RETENTION_DAYS: '365',
    ZI_LEAD_RETENTION_SHOP: 'zi-dev.myshopify.com',
    ZI_LEAD_RETENTION_TOKEN: 'test-retention-token-not-real',
    SHOPIFY_DEV_SHOP: 'zi-dev.myshopify.com',
    SHOPIFY_SHOP: 'zi-live.myshopify.com',
  }

  it('is a dry run unless --apply is given', async () => {
    const fake = createFakeCustomerStore([customer(1, 400)])
    const { log, lines } = logger()
    expect(await retentionCommand([], env, { makeStore: () => fake.store, now: () => NOW, log })).toBe(0)
    expect(fake.rows.size).toBe(1)
    expect(lines.join('\n')).toContain('dry run')
    expect(await retentionCommand(['--apply'], env, { makeStore: () => fake.store, now: () => NOW, log })).toBe(0)
    expect(fake.rows.size).toBe(0)
  })

  it('does nothing while switched off, refuses an unknown argument and never repeats the token', async () => {
    let made = 0
    const makeStore = () => {
      made++
      return createFakeCustomerStore().store
    }
    const { log, lines } = logger()
    expect(await retentionCommand(['--apply'], { ...env, ZI_LEAD_RETENTION: '' }, { makeStore, now: () => NOW, log })).toBe(3)
    expect(await retentionCommand(['--apply'], { ...env, ZI_LEAD_RETENTION_SHOP: 'nope' }, { makeStore, now: () => NOW, log })).toBe(3)
    expect(await retentionCommand(['--aply'], env, { makeStore, now: () => NOW, log })).toBe(2)
    expect(made).toBe(0)
    expect(lines.join('\n')).not.toContain('test-retention-token-not-real')
  })

  it('fails the run when a delete fails or is refused, so the schedule shows it', async () => {
    const failing = createFakeCustomerStore([customer(1, 400)])
    failing.store.delete = async () => {
      throw new CustomerStoreError('Shopify could not be reached')
    }
    const { log, lines } = logger()
    expect(await retentionCommand(['--apply'], env, { makeStore: () => failing.store, now: () => NOW, log })).toBe(1)
    expect(lines.join('\n')).toContain('failed 1')
    const refusing = createFakeCustomerStore([customer(1, 400)], { refuseDelete: new Set(['gid://shopify/Customer/1']) })
    expect(await retentionCommand(['--apply'], env, { makeStore: () => refusing.store, now: () => NOW, log })).toBe(1)
  })
})
